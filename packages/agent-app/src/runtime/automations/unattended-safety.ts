/**
 * Unattended-run safety for 24/7 agents (handoff 1222). Pure rules plus the small SQLite counters behind them.
 *
 * - Caps: per automation, turns per hour, turns per day and USD per day. A run that would pass a cap is HELD: no model
 *   call is made, the reason names the cap, the time it resets and the fix. Only raising the limit (an owner edit) lets
 *   work continue early; the window rolling forward lets it continue by itself.
 * - Counting is by run id in `automation_safety_turns` (idempotent, so a retried dispatch or a re-sent request id cannot
 *   count twice or slip past) and the USD figure is read from the turn ledger's own receipts for those runs.
 * - Crash-loop breaker: N failed automatic runs inside a window stop the wake path until the owner resumes it.
 * - Approval expiry: how long an approval raised by an unattended run may wait before the run is cancelled.
 */
import type { DatabaseSync } from 'node:sqlite';

import { DAY_MS, DEFAULT_LIMITS, HOUR_MS, limitsOf, scheduleDefaults, storedLimits, type HoldKind, type SafetyHold, type UnattendedLimits } from '../../shared/unattended-limits.ts';
export { DAY_MS, DEFAULT_LIMITS, HOUR_MS, limitsOf, scheduleDefaults, storedLimits };
export type { HoldKind, SafetyHold, UnattendedLimits };

export function ensureSafetyTables(db: DatabaseSync): void {
  db.exec(`CREATE TABLE IF NOT EXISTS automation_safety_turns (automation_id TEXT NOT NULL, run_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(automation_id, run_id));
    CREATE INDEX IF NOT EXISTS automation_safety_turns_by_time ON automation_safety_turns(automation_id, at);
    CREATE TABLE IF NOT EXISTS automation_safety (automation_id TEXT PRIMARY KEY, breaker_at TEXT, breaker_reason TEXT, cleared_at INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS automation_safety_notice (automation_id TEXT NOT NULL, key TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(automation_id, key));`);
  // #1294: a catch-up run stands in for firings missed while Muster was closed, so it is counted for the day but not the hour.
  const columns = db.prepare('PRAGMA table_info(automation_safety_turns)').all() as unknown as { name: string }[];
  if (!columns.some(c => c.name === 'catch_up')) db.exec('ALTER TABLE automation_safety_turns ADD COLUMN catch_up INTEGER NOT NULL DEFAULT 0');
}

/** One counted model turn. Keyed by run id: recording the same run again changes nothing. A catch-up turn is left out of the hourly window. */
export function recordTurn(db: DatabaseSync, automationId: string, runId: string, now: number, catchUp = false): void {
  db.prepare('INSERT OR IGNORE INTO automation_safety_turns (automation_id, run_id, at, catch_up) VALUES (?, ?, ?, ?)').run(automationId, runId, now, catchUp ? 1 : 0);
  db.prepare('DELETE FROM automation_safety_turns WHERE automation_id = ? AND at <= ?').run(automationId, now - 2 * DAY_MS);
}

/** Cost the turn ledger recorded for these runs. A turn with no price (null) adds nothing; the turn caps still see it. */
function ledgerCost(db: DatabaseSync, runIds: string[]): Map<string, number> {
  const out = new Map<string, number>();
  if (!runIds.length) return out;
  try {
    for (let i = 0; i < runIds.length; i += 200) {
      const chunk = runIds.slice(i, i + 200);
      const rows = db.prepare(`SELECT run_id, body FROM turn_ledger WHERE run_id IN (${chunk.map(() => '?').join(',')})`).all(...chunk) as unknown as { run_id: string; body: string }[];
      for (const r of rows) { try { const cost = (JSON.parse(r.body) as { costUsd?: unknown }).costUsd; if (typeof cost === 'number' && Number.isFinite(cost)) out.set(r.run_id, cost); } catch { /* an unreadable receipt adds nothing */ } }
    }
  } catch { /* the ledger table does not exist yet: nothing has settled */ }
  return out;
}

const when = (ms: number) => new Date(ms).toISOString();
const clock = (ms: number) => when(ms).replace('T', ' ').slice(0, 16) + ' UTC';
const money = (n: number) => `$${n.toFixed(2)}`;
const FIX = 'Raise the limit in this automation’s unattended-run limits (owner only), or wait for the window to reset.';

export interface CapUsage { turnsHour: number; turnsDay: number; usdDay: number }
type TurnRow = { run_id: string; at: number; catch_up: number };
const turnRows = (db: DatabaseSync, automationId: string, now: number) => db.prepare('SELECT run_id, at, catch_up FROM automation_safety_turns WHERE automation_id = ? AND at > ? ORDER BY at').all(automationId, now - DAY_MS) as unknown as TurnRow[];
/** The turns that count toward the hourly cap: catch-up runs stand in for missed firings and never use up the hour. */
const hourOf = (rows: TurnRow[], now: number) => rows.filter(r => r.at > now - HOUR_MS && !r.catch_up);
export function capUsage(db: DatabaseSync, automationId: string, now: number): CapUsage {
  const rows = turnRows(db, automationId, now);
  const costs = ledgerCost(db, rows.map(r => r.run_id));
  return { turnsHour: hourOf(rows, now).length, turnsDay: rows.length, usdDay: [...costs.values()].reduce((a, b) => a + b, 0) };
}

/** The first cap this automation has reached, or undefined while it is inside all of them. `catchUp`: the firing is a catch-up
 *  run, which the hourly cap does not count (#1294); the daily and spend caps still apply to it. */
export function evaluateCaps(db: DatabaseSync, automationId: string, limits: UnattendedLimits, now: number, catchUp = false): SafetyHold | undefined {
  const rows = turnRows(db, automationId, now);
  const hour = hourOf(rows, now);
  if (!catchUp && hour.length >= limits.turnsPerHour) {
    const resets = hour[hour.length - limits.turnsPerHour]!.at + HOUR_MS;
    return { kind: 'turns-hour', resetsAt: when(resets), reason: `This agent used its hourly limit of ${limits.turnsPerHour} unattended ${limits.turnsPerHour === 1 ? 'turn' : 'turns'} (${hour.length} in the last hour), so it is paused until ${clock(resets)}. No model call was made.`, fix: FIX };
  }
  if (rows.length >= limits.turnsPerDay) {
    const resets = rows[rows.length - limits.turnsPerDay]!.at + DAY_MS;
    return { kind: 'turns-day', resetsAt: when(resets), reason: `This agent used its daily limit of ${limits.turnsPerDay} unattended turns (${rows.length} in the last 24 hours), so it is paused until ${clock(resets)}. No model call was made.`, fix: FIX };
  }
  const costs = ledgerCost(db, rows.map(r => r.run_id));
  let spent = 0; for (const r of rows) spent += costs.get(r.run_id) ?? 0;
  if (spent >= limits.usdPerDay) {
    // The window frees up when enough of the oldest spend has aged out to bring the total back under the cap.
    let left = spent, resets = now + DAY_MS;
    for (const r of rows) { left -= costs.get(r.run_id) ?? 0; if (left < limits.usdPerDay) { resets = r.at + DAY_MS; break; } }
    return { kind: 'spend-day', resetsAt: when(resets), reason: `This agent reached its daily spend limit of ${money(limits.usdPerDay)} (${money(spent)} in the last 24 hours), so it is paused until ${clock(resets)}. No model call was made.`, fix: FIX };
  }
  return undefined;
}

export function breakerState(db: DatabaseSync, automationId: string): { at: string; reason: string } | undefined {
  const r = db.prepare('SELECT breaker_at, breaker_reason FROM automation_safety WHERE automation_id = ?').get(automationId) as { breaker_at: string | null; breaker_reason: string | null } | undefined;
  return r?.breaker_at ? { at: r.breaker_at, reason: r.breaker_reason ?? '' } : undefined;
}
export function breakerHold(state: { at: string; reason: string }): SafetyHold {
  return { kind: 'breaker', reason: state.reason, fix: 'Check why the runs fail (the last reasons are on the run list), then resume the agent. Nothing wakes it until you do; incoming events wait.' };
}
/**
 * Trips the pause when the agent keeps failing since the owner last resumed. Two rules share one pause, one notice and one resume:
 * the crash-loop rule (enough failures inside a short window) and the fatigue rule (N failed automatic runs in a row, however far apart).
 * Returns the new state, or undefined if nothing changed.
 */
export function tripBreaker(db: DatabaseSync, automationId: string, limits: UnattendedLimits, now: number): { at: string; reason: string } | undefined {
  if (breakerState(db, automationId)) return undefined;
  const cleared = (db.prepare('SELECT cleared_at FROM automation_safety WHERE automation_id = ?').get(automationId) as { cleared_at: number } | undefined)?.cleared_at ?? 0;
  const since = Math.max(cleared, now - limits.breakerWindowMinutes * 60_000);
  const failed = db.prepare(`SELECT reason, ended_at FROM automation_runs WHERE automation_id = ? AND status = 'failed' AND trigger != 'manual' ORDER BY ended_at DESC LIMIT 50`).all(automationId) as unknown as { reason: string | null; ended_at: string | null }[];
  const recent = failed.filter(r => r.ended_at && Date.parse(r.ended_at) > since);
  const tidy = (reason: string | null | undefined) => (reason ?? 'The run failed.').replace(/\s+/g, ' ').slice(0, 160);
  let reason: string | undefined;
  if (recent.length >= limits.breakerFailures) reason = `${recent.length} automatic runs failed within ${limits.breakerWindowMinutes} minutes, so this agent stopped waking up to protect you from a crash loop. Last failure: ${tidy(recent[0]?.reason)}`;
  else {
    // Fatigue: count the unbroken streak of failed automatic runs, newest first. A completed run ends the streak; skipped and missed runs are neutral.
    const results = db.prepare(`SELECT status, reason, ended_at FROM automation_runs WHERE automation_id = ? AND trigger != 'manual' AND status IN ('failed','completed') ORDER BY ended_at DESC, rowid DESC LIMIT ?`).all(automationId, limits.fatigueFailures + 1) as unknown as { status: string; reason: string | null; ended_at: string | null }[];
    let streak = 0;
    for (const r of results) { if (r.status !== 'failed' || !r.ended_at || Date.parse(r.ended_at) <= cleared) break; streak++; }
    if (streak >= limits.fatigueFailures) reason = `${streak} automatic runs failed in a row, so this agent was paused to stop it burning effort on something that is not working. Last error: ${tidy(results[0]?.reason)}`;
  }
  if (!reason) return undefined;
  const state = { at: when(now), reason };
  db.prepare(`INSERT INTO automation_safety (automation_id, breaker_at, breaker_reason, cleared_at) VALUES (?, ?, ?, 0) ON CONFLICT(automation_id) DO UPDATE SET breaker_at = excluded.breaker_at, breaker_reason = excluded.breaker_reason`).run(automationId, state.at, state.reason);
  return state;
}
/** The owner's explicit resume. Failures before this moment no longer count toward a new trip. */
export function clearBreaker(db: DatabaseSync, automationId: string, now: number): boolean {
  const had = Boolean(breakerState(db, automationId));
  db.prepare(`INSERT INTO automation_safety (automation_id, breaker_at, breaker_reason, cleared_at) VALUES (?, NULL, NULL, ?) ON CONFLICT(automation_id) DO UPDATE SET breaker_at = NULL, breaker_reason = NULL, cleared_at = excluded.cleared_at`).run(automationId, now);
  // A pause after this resume is a new event: the owner is told about it again.
  db.prepare("DELETE FROM automation_safety_notice WHERE automation_id = ? AND key LIKE 'breaker:%'").run(automationId);
  return had;
}

/** One owner notice per distinct hold (kind plus the moment it frees up), so held retries never repeat it. True the first time. */
export function noteOnce(db: DatabaseSync, automationId: string, key: string, now: number): boolean {
  const changed = db.prepare('INSERT OR IGNORE INTO automation_safety_notice (automation_id, key, at) VALUES (?, ?, ?)').run(automationId, key, now).changes;
  db.prepare('DELETE FROM automation_safety_notice WHERE automation_id = ? AND at <= ?').run(automationId, now - 3 * DAY_MS);
  return changed > 0;
}
export const holdKey = (hold: SafetyHold) => `${hold.kind}:${hold.resetsAt ?? 'owner'}`;

/** Milliseconds an unattended approval may wait. */
export const approvalWindowMs = (limits: UnattendedLimits) => limits.approvalMinutes * 60_000;
export const approvalExpiredReason = (minutes: number) => `Approval expired: nobody answered within ${minutes} minutes while this agent ran unattended, so the run was cancelled. Nothing was approved or run.`;
export const lateApprovalMessage = (minutes: number) => `This approval expired. It was raised by an unattended run and nobody answered within ${minutes} minutes, so the run was cancelled and the action was never approved. Start the work again if you still want it.`;

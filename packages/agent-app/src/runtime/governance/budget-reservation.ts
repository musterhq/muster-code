/**
 * F05 (c): budget reservations for team requests (#1241). Before a request to several agents starts, it reserves
 * runs × a per-run estimate of the project's monthly budget. Each agent run draws one estimate-sized share when it
 * starts; a run that does not fit in what is left of the reservation waits. When every task of the request has
 * finished (or after a day), the rest is released. Money held by an open reservation is not free for other starts.
 *
 * Amounts are in the project budget's unit: US dollars, or tokens for a token budget. The spend of a run is read from
 * the turn ledger by its chat, so a draw costs what the run really spent once it is done.
 *
 * The rows live in the governance SQLite file. Every method is synchronous, so a check and the write that follows it
 * cannot interleave with another start.
 */
import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import type { BudgetAsk, BudgetChoice, BudgetUnit } from '../../shared/domains/project-governance-protocol.ts';

export const RESERVATION_TTL_MS = 24 * 3_600_000;
/** Cold start: no priced run in this project yet. */
export const DEFAULT_RUN_ESTIMATE: Record<BudgetUnit, number> = { usd: 0.5, tokens: 50_000 };
const EPS = 1e-9;

export const RESERVATION_SCHEMA = `
CREATE TABLE IF NOT EXISTS budget_reservations(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,unit TEXT NOT NULL,per_run REAL NOT NULL,amount REAL NOT NULL,override INTEGER NOT NULL DEFAULT 0,created_at INTEGER NOT NULL,released_at INTEGER);
CREATE INDEX IF NOT EXISTS budget_reservations_open ON budget_reservations(project_id,released_at);
CREATE TABLE IF NOT EXISTS budget_draws(task_id TEXT PRIMARY KEY,reservation_id TEXT NOT NULL,project_id TEXT NOT NULL,chat_id TEXT,state TEXT NOT NULL,at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS budget_draws_reservation ON budget_draws(reservation_id);
`;

export interface Reservation { id: string; projectId: string; unit: BudgetUnit; perRun: number; amount: number; override: boolean; createdAt: number; taskIds: string[] }
/** A draw: `wait` (in the request, not started), `pending` (start in flight, no chat yet), `active` (running), `done`. */
type DrawState = 'wait' | 'pending' | 'active' | 'done';
interface DrawRow { task_id: string; reservation_id: string; chat_id: string | null; state: DrawState }
/** Spend of one run chat in the budget's unit. */
export type SpendOf = (chatId: string, unit: BudgetUnit) => number;

/** What admitting `runs` more runs would need, given the budget and what is spent and held. Null when it fits. */
export function admission(input: { unit: BudgetUnit; perRun: number; runs: number; limit: number; spent: number; held: number; estimated: boolean }): BudgetAsk | null {
  const need = input.perRun * input.runs, free = Math.max(0, input.limit - input.spent - input.held);
  if (need <= free + EPS) return null;
  const fits = input.perRun > 0 ? Math.min(input.runs - 1, Math.floor((free + EPS) / input.perRun)) : input.runs;
  return { unit: input.unit, perRun: input.perRun, runs: input.runs, need, free, fits: Math.max(0, fits), spent: input.spent, limit: input.limit, held: input.held, estimated: input.estimated };
}

/** The amount to reserve for a choice. Throws a sentence when the choice cannot be met. */
export function amountFor(ask: BudgetAsk | null, perRun: number, runs: number, choice: BudgetChoice | undefined): { amount: number; override: boolean } {
  if (!ask) return { amount: perRun * runs, override: false };
  if (choice === 'anyway') return { amount: perRun * runs, override: true };
  if (choice === 'smaller') {
    if (ask.fits < 1) throw new Error(`Not enough of the monthly budget is left for one run: about ${formatAmount(ask.unit, perRun)} is needed and ${formatAmount(ask.unit, ask.free)} is free.`);
    return { amount: perRun * ask.fits, override: false };
  }
  throw new Error(askSentence(ask));
}

export const formatAmount = (unit: BudgetUnit, n: number) => unit === 'usd' ? `$${n.toFixed(2)}` : `${Math.round(n).toLocaleString('en-US')} tokens`;
export const askSentence = (a: BudgetAsk) => `This request needs about ${formatAmount(a.unit, a.need)} (${a.runs} ${a.runs === 1 ? 'run' : 'runs'} × ${formatAmount(a.unit, a.perRun)}), and the project has ${formatAmount(a.unit, a.free)} of its budget free. Send it to fewer agents, or raise the monthly budget.`;

/** 75th percentile of the spend of the project's last 20 chats with usage, or the cold-start default. */
export function runEstimate(db: DatabaseSync | null, projectId: string, unit: BudgetUnit): { perRun: number; estimated: boolean } {
  const totals: number[] = [];
  try {
    if (db) {
      const value = unit === 'usd' ? 'SUM(cost)' : 'SUM(tok)';
      const rows = db.prepare(`SELECT ${value} AS v, MAX(at) AS at FROM (
          SELECT chat_id, json_extract(body,'$.costUsd') AS cost, COALESCE(json_extract(body,'$.tokens.input'),0)+COALESCE(json_extract(body,'$.tokens.output'),0) AS tok, created_at AS at FROM turn_ledger WHERE project_id=?
          UNION ALL SELECT chat_id, json_extract(body,'$.costUsd'), COALESCE(json_extract(body,'$.tokens.input'),0)+COALESCE(json_extract(body,'$.tokens.output'),0), ended_at FROM turn_ledger_history WHERE project_id=? AND chat_id IS NOT NULL
        ) GROUP BY chat_id HAVING v > 0 ORDER BY at DESC LIMIT 20`).all(projectId, projectId) as { v: number }[];
      for (const r of rows) totals.push(Number(r.v));
    }
  } catch { /* no ledger yet */ }
  if (!totals.length) return { perRun: DEFAULT_RUN_ESTIMATE[unit], estimated: true };
  totals.sort((a, b) => a - b);
  const p75 = totals[Math.min(totals.length - 1, Math.ceil(totals.length * 0.75) - 1)]!;
  return { perRun: unit === 'usd' ? Math.ceil(p75 * 100) / 100 : Math.ceil(p75), estimated: false };
}

/** What one chat has spent so far, from the turn ledger. */
export function chatSpend(db: DatabaseSync | null, chatId: string, unit: BudgetUnit): number {
  try {
    if (!db) return 0;
    const value = unit === 'usd' ? "COALESCE(json_extract(body,'$.costUsd'),0)" : "COALESCE(json_extract(body,'$.tokens.input'),0)+COALESCE(json_extract(body,'$.tokens.output'),0)";
    const r = db.prepare(`SELECT COALESCE(SUM(v),0) AS v FROM (SELECT ${value} AS v FROM turn_ledger WHERE chat_id=? UNION ALL SELECT ${value} FROM turn_ledger_history WHERE chat_id=?)`).get(chatId, chatId) as { v: number } | undefined;
    return Number(r?.v ?? 0);
  } catch { return 0; }
}

export type DrawResult = { ok: true; reservation: Reservation | null } | { ok: false; reservation: Reservation; left: number; exhausted: boolean };

export class BudgetReservations {
  constructor(private db: DatabaseSync, private clock: () => number = Date.now) { db.exec(RESERVATION_SCHEMA); }

  private row(r: Record<string, unknown>): Reservation {
    const taskIds = (this.db.prepare('SELECT task_id FROM budget_draws WHERE reservation_id=? ORDER BY rowid').all(String(r.id)) as { task_id: string }[]).map(d => d.task_id);
    return { id: String(r.id), projectId: String(r.project_id), unit: r.unit === 'tokens' ? 'tokens' : 'usd', perRun: Number(r.per_run), amount: Number(r.amount), override: Number(r.override) === 1, createdAt: Number(r.created_at), taskIds };
  }
  private draws(reservationId: string): DrawRow[] { return this.db.prepare('SELECT task_id,reservation_id,chat_id,state FROM budget_draws WHERE reservation_id=?').all(reservationId) as unknown as DrawRow[]; }

  /** Holds `amount` for these tasks. A task already in an open reservation keeps that one. */
  create(input: { projectId: string; unit: BudgetUnit; perRun: number; amount: number; override: boolean; taskIds: string[] }): Reservation | null {
    const fresh = input.taskIds.filter(t => !this.forTask(t));
    if (!fresh.length) return null;
    const id = randomUUID(), at = this.clock();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('INSERT INTO budget_reservations(id,project_id,unit,per_run,amount,override,created_at) VALUES(?,?,?,?,?,?,?)').run(id, input.projectId, input.unit, input.perRun, input.amount, input.override ? 1 : 0, at);
      const add = this.db.prepare("INSERT INTO budget_draws(task_id,reservation_id,project_id,chat_id,state,at) VALUES(?,?,?,NULL,'wait',?) ON CONFLICT(task_id) DO UPDATE SET reservation_id=excluded.reservation_id,project_id=excluded.project_id,chat_id=NULL,state='wait',at=excluded.at");
      for (const t of fresh) add.run(t, id, input.projectId, at);
      this.db.exec('COMMIT');
    } catch (e) { this.db.exec('ROLLBACK'); throw e; }
    return this.get(id)!;
  }
  get(id: string): Reservation | undefined { const r = this.db.prepare('SELECT * FROM budget_reservations WHERE id=?').get(id) as Record<string, unknown> | undefined; return r ? this.row(r) : undefined; }
  open(projectId: string): Reservation[] { return (this.db.prepare('SELECT * FROM budget_reservations WHERE project_id=? AND released_at IS NULL ORDER BY created_at').all(projectId) as Record<string, unknown>[]).map(r => this.row(r)); }
  /** The open reservation a task belongs to. */
  forTask(taskId: string): Reservation | undefined {
    const r = this.db.prepare('SELECT r.* FROM budget_draws d JOIN budget_reservations r ON r.id=d.reservation_id WHERE d.task_id=? AND r.released_at IS NULL').get(taskId) as Record<string, unknown> | undefined;
    return r ? this.row(r) : undefined;
  }

  /** What is left of a reservation for new draws: a running or starting draw (or a finished one not yet in the ledger) counts at least one estimate. */
  left(r: Reservation, spendOf: SpendOf): number {
    let used = 0;
    for (const d of this.draws(r.id)) {
      if (d.state === 'wait') continue;
      const spent = d.chat_id ? spendOf(d.chat_id, r.unit) : 0;
      // A finished run costs what it spent. Its last turn can reach the ledger a moment after the run settles, so a run with
      // nothing recorded yet still counts one estimate rather than zero.
      used += d.state === 'done' && spent > 0 ? spent : Math.max(r.perRun, spent);
    }
    return r.amount - used;
  }
  /** Money an open reservation holds that the ledger does not show as spent yet: not free for anything else. */
  held(projectId: string, spendOf: SpendOf, except?: string): number {
    let sum = 0;
    for (const r of this.open(projectId)) {
      if (r.id === except) continue;
      const spent = this.draws(r.id).reduce((n, d) => n + (d.chat_id ? spendOf(d.chat_id, r.unit) : 0), 0);
      sum += Math.max(0, r.amount - spent);
    }
    return sum;
  }

  /** A start of a task takes one share of its reservation. Tasks outside every reservation pass with `reservation: null`. */
  draw(taskId: string, spendOf: SpendOf): DrawResult {
    const r = this.forTask(taskId);
    if (!r) return { ok: true, reservation: null };
    const mine = this.db.prepare('SELECT state FROM budget_draws WHERE task_id=?').get(taskId) as { state: DrawState } | undefined;
    // A task that already drew (a restart of the same request) keeps its share.
    if (mine && mine.state !== 'wait' && mine.state !== 'done') return { ok: true, reservation: r };
    const left = this.left(r, spendOf);
    if (!r.override && left + EPS < r.perRun) {
      const running = this.draws(r.id).some(d => d.state === 'pending' || d.state === 'active');
      return { ok: false, reservation: r, left: Math.max(0, left), exhausted: !running };
    }
    this.db.prepare("UPDATE budget_draws SET state='pending',chat_id=NULL,at=? WHERE task_id=?").run(this.clock(), taskId);
    return { ok: true, reservation: r };
  }
  /** The run chat exists: its spend now counts against the draw. */
  bind(taskId: string, chatId: string): void { this.db.prepare("UPDATE budget_draws SET state='active',chat_id=?,at=? WHERE task_id=? AND state IN ('pending','active')").run(chatId, this.clock(), taskId); }
  /** The start failed before a run existed: the share goes back. */
  undo(taskId: string): void { this.db.prepare("UPDATE budget_draws SET state='wait',at=? WHERE task_id=? AND state='pending'").run(this.clock(), taskId); }
  /** The run ended: the draw now costs what the run spent. */
  finish(chatId: string): void { this.db.prepare("UPDATE budget_draws SET state='done',at=? WHERE chat_id=? AND state='active'").run(this.clock(), chatId); }

  /** Releases reservations none of whose tasks can still start or run, and any older than a day. Returns the released ones. */
  sweep(projectId: string, live: (taskId: string) => boolean): Reservation[] {
    const out: Reservation[] = [], at = this.clock();
    for (const r of this.open(projectId)) {
      if (at - r.createdAt < RESERVATION_TTL_MS && r.taskIds.some(live)) continue;
      this.db.prepare('UPDATE budget_reservations SET released_at=? WHERE id=?').run(at, r.id);
      out.push(r);
    }
    return out;
  }
  purgeTask(taskId: string): void { this.db.prepare('DELETE FROM budget_draws WHERE task_id=?').run(taskId); }
  purgeProject(projectId: string): void { this.db.prepare('DELETE FROM budget_draws WHERE project_id=?').run(projectId); this.db.prepare('DELETE FROM budget_reservations WHERE project_id=?').run(projectId); }
}

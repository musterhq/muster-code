import type { PoolClient } from 'pg';
import { PolicyError } from '../policy.ts';
import { lease } from './task-leases.ts';
import { chainReceipt, type ReceiptSigner } from './receipt-chain.ts';

/**
 * What a worker spent on one run of one ticket. Rows are appended, never edited: the table refuses UPDATE and DELETE, so a report
 * cannot be rewritten after the fact. A row belongs to a lease (one run) and, through it, to the ticket revision the run started on.
 * Nothing here says whether the work was accepted: that is read later from the ticket's own immutable review history.
 */
export const usageSchema = `
CREATE TABLE IF NOT EXISTS hosted_task_usage (
  org_id uuid NOT NULL, project_id text NOT NULL, task_id uuid NOT NULL, revision integer NOT NULL, lease_id uuid NOT NULL,
  request_id text NOT NULL, actor text NOT NULL, provider text NOT NULL, model text NOT NULL,
  input_tokens bigint NOT NULL CHECK(input_tokens BETWEEN 0 AND 2000000000), output_tokens bigint NOT NULL CHECK(output_tokens BETWEEN 0 AND 2000000000),
  cost_micro bigint NOT NULL CHECK(cost_micro BETWEEN 0 AND 1000000000), duration_ms integer NOT NULL CHECK(duration_ms BETWEEN 0 AND 86400000),
  synthetic boolean NOT NULL, payload jsonb NOT NULL, reported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(org_id,project_id,task_id,lease_id,request_id),
  FOREIGN KEY(org_id,project_id,task_id,revision) REFERENCES hosted_task_history
);
CREATE INDEX IF NOT EXISTS hosted_task_usage_project ON hosted_task_usage(org_id,project_id,task_id);
CREATE OR REPLACE FUNCTION hosted_task_usage_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'hosted_task_usage is append-only'; END $$;
DROP TRIGGER IF EXISTS hosted_task_usage_frozen ON hosted_task_usage;
CREATE TRIGGER hosted_task_usage_frozen BEFORE UPDATE OR DELETE ON hosted_task_usage FOR EACH ROW EXECUTE FUNCTION hosted_task_usage_frozen();`;

export const MAX_REPORTS_PER_RUN = 100;
export interface Usage { provider: string; model: string; inputTokens: number; outputTokens: number; costMicro: number; durationMs: number; synthetic: boolean }
const bad = (message: string): never => { throw new PolicyError(message, 400, 'bad-input'); };
const KEYS = ['provider', 'model', 'inputTokens', 'outputTokens', 'costUsd', 'durationMs', 'synthetic'];

const whole = (value: unknown, max: number, name: string): number => (Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max ? value as number : bad(`${name} must be a whole number from 0 to ${max}.`));
const label = (value: unknown, name: string, fallback?: string): string => {
  if (value === undefined && fallback !== undefined) return fallback;
  return typeof value === 'string' && value.trim() && value.length <= 128 && !/[\0-\u001f]/.test(value) ? value.trim() : bad(`${name} must be 1 to 128 printable characters.`);
};

/** Strict: unknown fields (an `accepted` flag, a ticket state) are refused, numbers are bounded, money becomes whole millionths of a dollar. */
export function parseUsage(raw: unknown): Usage {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return bad('usage must be an object.');
  const u = raw as Record<string, unknown>;
  if (Object.keys(u).some(key => !KEYS.includes(key))) return bad('Unsupported usage field.');
  if (typeof u.costUsd !== 'number' || !Number.isFinite(u.costUsd) || u.costUsd < 0 || u.costUsd > 1000) return bad('costUsd must be a number from 0 to 1000.');
  if (u.synthetic !== undefined && typeof u.synthetic !== 'boolean') return bad('synthetic must be true or false.');
  return { provider: label(u.provider, 'provider', 'unknown'), model: label(u.model, 'model'), inputTokens: whole(u.inputTokens, 2_000_000_000, 'inputTokens'),
    outputTokens: whole(u.outputTokens, 2_000_000_000, 'outputTokens'), costMicro: Math.round(u.costUsd * 1_000_000), durationMs: whole(u.durationMs, 86_400_000, 'durationMs'),
    synthetic: u.synthetic === true };
}

/** The most a model can plausibly cost per token (about $150 per million, above any list price), and an allowance for charges that are not tokens. */
export const MAX_MICRO_PER_TOKEN = 150, NON_TOKEN_ALLOWANCE_MICRO = 50_000;
/**
 * What the server records, which is not exactly what the worker said. `synthetic` is the server's own label for the worker (set by an
 * administrator when it was created); a worker cannot mark its own spend synthetic to hide it from the cost totals, and cannot clear it.
 * A real worker's cost is held to what its token counts can cost; a larger figure is stored clamped, with what was reported kept beside it.
 */
async function normalise(db: PoolClient, actor: string, reported: Usage): Promise<Usage & { reportedCostMicro?: number }> {
  const synthetic = (await db.query('SELECT synthetic FROM hosted_workers WHERE service_user_id=$1', [actor])).rows[0]?.synthetic === true;
  if (synthetic) return { ...reported, synthetic: true };
  const ceiling = (reported.inputTokens + reported.outputTokens) * MAX_MICRO_PER_TOKEN + NON_TOKEN_ALLOWANCE_MICRO;
  return reported.costMicro > ceiling ? { ...reported, synthetic: false, costMicro: ceiling, reportedCostMicro: reported.costMicro } : { ...reported, synthetic: false };
}

type Scope = [string, string];
/**
 * Stores one report for the run the caller holds, under the project write lock. `leaseId` must be this credential's own, unfinished,
 * accepted lease at the ticket's current revision: a stale, foreign or unaccepted lease records nothing. Returns false when the same
 * request id already recorded the same numbers (a retry); the same id with different numbers is a conflict.
 */
export async function recordUsage(db: PoolClient, scope: Scope, taskId: string, revision: number, leaseId: string, binding: string, actor: string, requestId: string, reported: Usage, allowExpired: boolean, finishing = false, signer: ReceiptSigner | null = null) {
  const held = await lease(db, scope, taskId);
  if (!held || held.actor !== actor || held.credential !== binding || held.lease_id !== leaseId || held.revision !== revision || (held.completed && !finishing)) throw new PolicyError('Invalid lease.', 409, 'conflict');
  if (!held.ack_id) throw new PolicyError('Accept the lease before execution.', 409, 'conflict');
  if (!allowExpired && held.expired) throw new PolicyError('Lease expired.', 409, 'conflict');
  const usage = await normalise(db, actor, reported);
  const existing = (await db.query('SELECT payload=$6::jsonb AS same FROM hosted_task_usage WHERE org_id=$1 AND project_id=$2 AND task_id=$3 AND lease_id=$4 AND request_id=$5', [...scope, taskId, leaseId, requestId, JSON.stringify(usage)])).rows[0];
  if (existing) {
    if (!existing.same) throw new PolicyError('Request ID already used.', 409, 'conflict');
    return false;
  }
  const count = (await db.query('SELECT count(*)::int AS n FROM hosted_task_usage WHERE org_id=$1 AND project_id=$2 AND task_id=$3 AND lease_id=$4', [...scope, taskId, leaseId])).rows[0].n;
  if (count >= MAX_REPORTS_PER_RUN) throw new PolicyError('Too many usage reports for one run.', 429, 'limit');
  await db.query(`INSERT INTO hosted_task_usage(org_id,project_id,task_id,revision,lease_id,request_id,actor,provider,model,input_tokens,output_tokens,cost_micro,duration_ms,synthetic,payload)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
  [...scope, taskId, revision, leaseId, requestId, actor, usage.provider, usage.model, usage.inputTokens, usage.outputTokens, usage.costMicro, usage.durationMs, usage.synthetic, usage]);
  await chainReceipt(db, scope, taskId, leaseId, requestId, signer);
  return true;
}

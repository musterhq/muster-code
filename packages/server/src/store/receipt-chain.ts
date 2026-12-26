import type { Pool, PoolClient } from 'pg';
import { GENESIS, KEYED_PREFIX, canonical, chainDigest, type ChainAnchor } from '../audit.ts';

/**
 * A hash chain over the usage reports workers send (the receipts behind the Ledger, the cost report and Outputs). The reports themselves are
 * append-only rows; the chain is what makes a rewrite of one, a deleted one or an injected one visible. Each link covers the whole receipt
 * and the link before it, so editing a number, removing a receipt from the middle, or adding one that never went through the server all fail
 * `verifyReceiptChain`. With a key (see audit.ts) a person who can edit the database cannot recompute it.
 */
export const receiptChainSchema = `
CREATE TABLE IF NOT EXISTS hosted_receipt_chain (
  seq bigserial PRIMARY KEY, org_id uuid NOT NULL, project_id text NOT NULL, task_id uuid NOT NULL, lease_id uuid NOT NULL, request_id text NOT NULL,
  prev_hash text NOT NULL, hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(org_id,project_id,task_id,lease_id,request_id)
);
CREATE OR REPLACE FUNCTION hosted_receipt_chain_frozen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'hosted_receipt_chain is append-only'; END $$;
DROP TRIGGER IF EXISTS hosted_receipt_chain_frozen ON hosted_receipt_chain;
CREATE TRIGGER hosted_receipt_chain_frozen BEFORE UPDATE OR DELETE ON hosted_receipt_chain FOR EACH ROW EXECUTE FUNCTION hosted_receipt_chain_frozen();`;

/** How new receipts are signed: with `key` they are HMAC-signed; `anchor` remembers (outside the database) where signing starts. Neither: plain SHA-256. */
export interface ReceiptSigner { key: Buffer | null; anchor: ChainAnchor | null }

const FIELDS = `u.org_id::text AS org_id, u.project_id, u.task_id::text AS task_id, u.revision, u.lease_id::text AS lease_id, u.request_id, u.actor, u.provider, u.model,
  u.input_tokens::text AS input_tokens, u.output_tokens::text AS output_tokens, u.cost_micro::text AS cost_micro, u.duration_ms, u.synthetic, u.payload,
  to_char(u.reported_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US') AS reported_at`;
const text = (r: Record<string, unknown>) => canonical({ org: r.org_id, project: r.project_id, task: r.task_id, revision: r.revision, lease: r.lease_id, request: r.request_id,
  actor: r.actor, provider: r.provider, model: r.model, input: r.input_tokens, output: r.output_tokens, cost: r.cost_micro, duration: r.duration_ms, synthetic: r.synthetic,
  payload: r.payload, at: r.reported_at });

/** Adds the receipt just stored to the chain, in the same transaction. Receipts take turns under one lock so every link names the one before it. */
export async function chainReceipt(db: PoolClient, scope: [string, string], taskId: string, leaseId: string, requestId: string, signer: ReceiptSigner | null): Promise<void> {
  await db.query(`SELECT pg_advisory_xact_lock(hashtextextended('hosted-receipt-chain',0))`);
  const row = (await db.query(`SELECT ${FIELDS} FROM hosted_task_usage u WHERE u.org_id=$1 AND u.project_id=$2 AND u.task_id=$3 AND u.lease_id=$4 AND u.request_id=$5`, [...scope, taskId, leaseId, requestId])).rows[0];
  const prev = (await db.query('SELECT hash FROM hosted_receipt_chain ORDER BY seq DESC LIMIT 1')).rows[0]?.hash as string | undefined ?? GENESIS;
  const key = signer?.key ?? null;
  const hash = chainDigest(key, prev, text(row));
  const seq = (await db.query(`INSERT INTO hosted_receipt_chain(org_id,project_id,task_id,lease_id,request_id,prev_hash,hash) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING seq::text AS seq`,
    [...scope, taskId, leaseId, requestId, prev, hash])).rows[0].seq as string;
  if (key && signer?.anchor && signer.anchor.get() === null) signer.anchor.set(Number(seq));
}

export interface ReceiptChainReport { ok: boolean; entries: number; head: string; brokenAt: number | null; keyed: number; /** Receipts stored before the chain existed. */ legacy: number; reason?: string }

/** Re-derives every link from the receipts as they are now. */
export async function verifyReceiptChain(pool: Pool, signer: ReceiptSigner | null): Promise<ReceiptChainReport> {
  const key = signer?.key ?? null, from = signer?.anchor?.get() ?? null;
  let prev = GENESIS, after = '0', entries = 0, keyed = 0;
  for (;;) {
    const page = (await pool.query(`SELECT c.seq::text AS seq, c.prev_hash, c.hash, u.request_id AS present, ${FIELDS}
      FROM hosted_receipt_chain c LEFT JOIN hosted_task_usage u ON u.org_id=c.org_id AND u.project_id=c.project_id AND u.task_id=c.task_id AND u.lease_id=c.lease_id AND u.request_id=c.request_id
      WHERE c.seq>$1::bigint ORDER BY c.seq LIMIT 2000`, [after])).rows;
    if (!page.length) break;
    for (const r of page) {
      entries++;
      const seq = Number(r.seq);
      const broken = (reason: string): ReceiptChainReport => ({ ok: false, entries, head: prev, brokenAt: seq, keyed, legacy: 0, reason });
      if (r.prev_hash !== prev) return broken('A receipt was removed or the order changed: this one does not follow the one before it.');
      if (r.present === null) return broken('The receipt this link covers is gone.');
      const isKeyed = (r.hash as string).startsWith(KEYED_PREFIX);
      if (isKeyed) {
        if (!key) return broken('The receipts are signed with the server key and no key was given, so they cannot be checked.');
        keyed++;
      } else {
        if (keyed) return broken('A plain link follows signed ones.');
        if (from !== null && seq >= from) return broken('This link should be signed with the server key.');
      }
      if (chainDigest(isKeyed ? key : null, prev, text(r)) !== r.hash) return broken('The receipt does not match its link: it was changed after it was recorded.');
      prev = r.hash; after = r.seq;
    }
  }
  const stray = (await pool.query(`SELECT count(*)::int AS n FROM hosted_task_usage u
    WHERE NOT EXISTS (SELECT 1 FROM hosted_receipt_chain c WHERE c.org_id=u.org_id AND c.project_id=u.project_id AND c.task_id=u.task_id AND c.lease_id=u.lease_id AND c.request_id=u.request_id)
      AND u.reported_at >= COALESCE((SELECT min(created_at) FROM hosted_receipt_chain), 'infinity')`)).rows[0];
  const legacy = (await pool.query(`SELECT count(*)::int AS n FROM hosted_task_usage u
    WHERE NOT EXISTS (SELECT 1 FROM hosted_receipt_chain c WHERE c.org_id=u.org_id AND c.project_id=u.project_id AND c.task_id=u.task_id AND c.lease_id=u.lease_id AND c.request_id=u.request_id)
      AND u.reported_at < COALESCE((SELECT min(created_at) FROM hosted_receipt_chain), 'infinity')`)).rows[0].n as number;
  if (stray.n) return { ok: false, entries, head: prev, brokenAt: null, keyed, legacy, reason: `${stray.n} receipt(s) were stored without going through the server (not in the chain).` };
  return { ok: true, entries, head: prev, brokenAt: null, keyed, legacy };
}

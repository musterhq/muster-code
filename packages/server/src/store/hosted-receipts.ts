import type { Pool } from 'pg';
import { hostedFeed } from './hosted-work-read.ts';

// What the Ledger, the project cost report and the Outputs list say about hosted tickets. Everything is read from the tables the lease protocol
// already writes (usage reports, ticket history, leases): nothing is stored separately, so these lists cannot drift from the tickets.

/** One usage report a worker sent, with what became of the run it belongs to. */
export interface HostedReceipt {
  projectId: string; taskId: string; leaseId: string; requestId: string; title: string; worker: string | null;
  provider: string; model: string; inputTokens: number; outputTokens: number; costUsd: number; durationMs: number; synthetic: boolean;
  /** ISO time the report arrived. */
  at: string;
  /** `completed`: the worker handed the ticket in. `running`: its lease is still held. `interrupted`: the lease ran out or the ticket was taken back. */
  outcome: 'completed' | 'running' | 'interrupted';
  /** The receipt's link in the tamper-evident chain (receipt-chain.ts); null for reports stored before the chain existed. */
  prevHash: string | null; hash: string | null;
}

/** What a worker handed in: a ticket waiting for review or already verified, with the first note of its evidence. */
export interface HostedOutput { projectId: string; taskId: string; title: string; state: string; worker: string | null; note: string; at: string }

const iso = (v: unknown) => v instanceof Date ? v.toISOString() : String(v);

/** Newest-first usage reports of these projects (the caller has already narrowed them to what the person may see). */
export async function hostedReceipts(pool: Pool, projectIds: readonly string[], limit: number, taskId: string | null = null): Promise<HostedReceipt[]> {
  if (!projectIds.length) return [];
  const rows = (await pool.query(`SELECT x.project_id, x.task_id::text AS task_id, x.lease_id::text AS lease_id, x.request_id, x.provider, x.model,
      x.input_tokens, x.output_tokens, x.cost_micro, x.duration_ms, x.synthetic, x.reported_at, h.record->>'title' AS title, w.name AS worker, rc.prev_hash, rc.hash,
      CASE
        WHEN EXISTS (SELECT 1 FROM hosted_task_history c WHERE c.org_id=x.org_id AND c.project_id=x.project_id AND c.task_id=x.task_id AND c.revision>x.revision
          AND c.operation='project.tasks.dispatch' AND c.payload->>'action'='complete' AND c.actor=x.actor
          AND NOT EXISTS (SELECT 1 FROM hosted_task_history d WHERE d.org_id=x.org_id AND d.project_id=x.project_id AND d.task_id=x.task_id AND d.revision>x.revision AND d.revision<c.revision)) THEN 'completed'
        WHEN EXISTS (SELECT 1 FROM hosted_task_leases l WHERE l.org_id=x.org_id AND l.project_id=x.project_id AND l.task_id=x.task_id AND l.lease_id=x.lease_id
          AND NOT l.completed AND l.expires_at>clock_timestamp()) THEN 'running'
        ELSE 'interrupted' END AS outcome
    FROM hosted_task_usage x
    JOIN hosted_task_history h ON h.org_id=x.org_id AND h.project_id=x.project_id AND h.task_id=x.task_id AND h.revision=x.revision
    LEFT JOIN hosted_workers w ON w.service_user_id=x.actor
    LEFT JOIN hosted_receipt_chain rc ON rc.org_id=x.org_id AND rc.project_id=x.project_id AND rc.task_id=x.task_id AND rc.lease_id=x.lease_id AND rc.request_id=x.request_id
    WHERE x.project_id=ANY($1::text[]) AND ($3::uuid IS NULL OR x.task_id=$3::uuid)
    ORDER BY x.reported_at DESC, x.request_id DESC LIMIT $2`, [[...projectIds], limit, taskId])).rows;
  return rows.map(r => ({
    projectId: r.project_id, taskId: r.task_id, leaseId: r.lease_id, requestId: r.request_id, title: r.title ?? 'Task', worker: r.worker ?? null,
    provider: r.provider, model: r.model, inputTokens: Number(r.input_tokens), outputTokens: Number(r.output_tokens), costUsd: Number(r.cost_micro) / 1_000_000,
    durationMs: Number(r.duration_ms), synthetic: r.synthetic === true, at: iso(r.reported_at), outcome: r.outcome,
    prevHash: r.prev_hash ?? null, hash: r.hash ?? null,
  }));
}

/** The tickets of these projects that a worker handed in and that carry evidence, newest first. */
export async function hostedOutputs(pool: Pool, projectIds: readonly string[], limit: number): Promise<HostedOutput[]> {
  if (!projectIds.length) return [];
  const rows = (await pool.query(`SELECT l.project_id, l.task_id::text AS task_id, l.state, h.record, w.name AS worker
    FROM hosted_task_latest l
    JOIN hosted_task_history h ON h.org_id=l.org_id AND h.project_id=l.project_id AND h.task_id=l.task_id AND h.revision=l.revision
    LEFT JOIN hosted_workers w ON w.service_user_id=l.owner_id
    WHERE l.project_id=ANY($1::text[]) AND l.state IN ('review','implemented','verified') AND jsonb_array_length(COALESCE(h.record->'evidence','[]'::jsonb))>0
    ORDER BY h.record->>'updatedAt' DESC, l.task_id LIMIT $2`, [[...projectIds], limit])).rows;
  return rows.map(r => {
    const evidence = (r.record.evidence as unknown[]).filter((e): e is string => typeof e === 'string');
    return { projectId: r.project_id, taskId: r.task_id, title: String(r.record.title ?? 'Task'), state: r.state, worker: r.worker ?? null,
      note: evidence.find(e => !/^(Finding|Review|Verified):/.test(e)) ?? evidence[0] ?? '', at: String(r.record.updatedAt ?? '') };
  });
}

/** The newest activity lines of every project, as ordinary rows. */
export async function hostedActivity(pool: Pool, projectIds: readonly string[], limit: number) {
  const out: { projectId: string; id: string; summary: string; at: string; taskId: string | null }[] = [];
  for (const id of projectIds) {
    const db = await pool.connect();
    try {
      const org = (await db.query('SELECT org_id FROM hosted_task_projects WHERE project_id=$1', [id])).rows[0]?.org_id as string | undefined;
      if (!org) continue;
      for (const item of (await hostedFeed(db, [org, id], limit)).items) out.push({ projectId: id, id: item.id, summary: item.summary, at: item.createdAt, taskId: item.refId });
    } finally { db.release(); }
  }
  return out;
}

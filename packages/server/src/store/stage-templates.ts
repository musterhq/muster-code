import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { validateTemplate, type SavedStageTemplate } from '../../../agent-app/src/shared/stage-templates.ts';
import { PolicyError } from '../policy.ts';

/**
 * Reusable stage templates (13-1460). A private template is its author's alone; a team template is read by every signed-in person on the server
 * and published or changed only by an administrator. A name is unique per author for private and per server for team; saving over one needs
 * its id and the time it was last saved, so nothing is overwritten silently.
 */
export const stageTemplateSchema = `
CREATE TABLE IF NOT EXISTS hosted_stage_templates (
  id uuid PRIMARY KEY, author_id text NOT NULL, author_name text NOT NULL, scope text NOT NULL CHECK (scope IN ('private','team')),
  name text NOT NULL, stages jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX IF NOT EXISTS hosted_stage_templates_team ON hosted_stage_templates(lower(name)) WHERE scope='team';
CREATE UNIQUE INDEX IF NOT EXISTS hosted_stage_templates_private ON hosted_stage_templates(author_id,lower(name)) WHERE scope='private';`;

export interface TemplateActor { id: string; name: string; admin: boolean; canWrite: boolean }
type Row = { id: string; author_id: string; author_name: string; scope: 'private' | 'team'; name: string; stages: SavedStageTemplate['stages']; updated_at: Date };
const view = (r: Row, me: string): SavedStageTemplate => ({ id: r.id, name: r.name, scope: r.scope, stages: r.stages, author: r.author_name, mine: r.author_id === me, updatedAt: r.updated_at.toISOString() });

export async function listTemplates(pool: Pool, me: TemplateActor): Promise<SavedStageTemplate[]> {
  return (await pool.query<Row>("SELECT * FROM hosted_stage_templates WHERE scope='team' OR author_id=$1 ORDER BY scope, lower(name) LIMIT 500", [me.id])).rows.map(r => view(r, me.id));
}

/** The one server-side gate (13-1460B): viewers change nothing; only administrators publish or change team templates; nobody sees another's private template. Returns the refusal, or null. */
export function authoriseTemplate(me: TemplateActor, action: 'save' | 'delete', scope: 'private' | 'team' | undefined, row: Pick<Row, 'author_id' | 'scope'> | undefined): PolicyError | null {
  if (row && row.scope === 'private' && row.author_id !== me.id) return new PolicyError('Unknown template.', 404, 'not-found');
  if (!me.canWrite) return new PolicyError('A viewer cannot change templates.', 403, 'forbidden');
  if ((scope === 'team' || row?.scope === 'team') && !me.admin) return new PolicyError('Only an administrator can publish or change a team template.', 403, 'forbidden');
  return null;
}

async function editable(pool: Pool, me: TemplateActor, action: 'save' | 'delete', scope: 'private' | 'team' | undefined, id: unknown, updatedAt: unknown): Promise<Row> {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) throw new PolicyError('Unknown template.', 404, 'not-found');
  const row = (await pool.query<Row>('SELECT * FROM hosted_stage_templates WHERE id=$1', [id])).rows[0];
  if (!row) throw new PolicyError('Unknown template.', 404, 'not-found');
  const refused = authoriseTemplate(me, action, scope, row);
  if (refused) throw refused;
  if (updatedAt !== row.updated_at.toISOString()) throw stale(row.name);
  return row;
}
const stale = (name: string) => new PolicyError(`"${name}" was changed since you opened it. Reload the templates and try again.`, 409, 'conflict');

export async function saveTemplate(pool: Pool, me: TemplateActor, input: Record<string, unknown>): Promise<SavedStageTemplate> {
  const checked = validateTemplate(input.template);
  if (!checked.ok) throw new PolicyError(checked.error, 400, 'bad-input');
  const t = checked.template;
  const before = input.id !== undefined ? await editable(pool, me, 'save', t.scope, input.id, input.updatedAt) : undefined;
  if (!before) { const refused = authoriseTemplate(me, 'save', t.scope, undefined); if (refused) throw refused; }
  const clash = (await pool.query<{ id: string }>(`SELECT id FROM hosted_stage_templates WHERE lower(name)=lower($1) AND scope=$2 AND ($2='team' OR author_id=$3) AND id IS DISTINCT FROM $4::uuid`,
    [t.name, t.scope, me.id, input.id ?? null])).rows[0];
  if (clash) throw new PolicyError(`A ${t.scope} template named "${t.name}" already exists. Choose another name or open that one to replace it.`, 409, 'exists');
  const row = before
    ? (await pool.query<Row>('UPDATE hosted_stage_templates SET scope=$2, name=$3, stages=$4::jsonb, updated_at=clock_timestamp() WHERE id=$1 AND updated_at=$5 RETURNING *',
      [before.id, t.scope, t.name, JSON.stringify(t.stages), before.updated_at])).rows[0]
    : (await pool.query<Row>('INSERT INTO hosted_stage_templates(id,author_id,author_name,scope,name,stages) VALUES($1,$2,$3,$4,$5,$6::jsonb) RETURNING *',
      [randomUUID(), me.id, me.name, t.scope, t.name, JSON.stringify(t.stages)])).rows[0];
  if (!row) throw stale(before?.name ?? t.name);
  return view(row, me.id);
}

export async function deleteTemplate(pool: Pool, me: TemplateActor, input: Record<string, unknown>): Promise<{ ok: true }> {
  const row = await editable(pool, me, 'delete', undefined, input.id, input.updatedAt);
  const gone = await pool.query('DELETE FROM hosted_stage_templates WHERE id=$1 AND updated_at=$2', [row.id, row.updated_at]);
  if (!gone.rowCount) throw stale(row.name);
  return { ok: true };
}

/** Reusable stage templates: a named sequence of stages a person keeps for themselves (private) or shares with everyone on the server (team). */
export type TemplateScope = 'private' | 'team';
export interface TemplateStage { name: string; tickets: string[] }
export interface StageTemplate { name: string; scope: TemplateScope; stages: TemplateStage[] }
export interface SavedStageTemplate extends StageTemplate { id: string; author: string; mine: boolean; updatedAt: string }

const str = (v: unknown) => typeof v === 'string' ? v.trim() : '';

/** Checks a template before it is saved or applied; the stage names follow the split form's "Stage: ticket" lines. */
export function validateTemplate(raw: unknown): { ok: true; template: StageTemplate } | { ok: false; error: string } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const name = str(r.name);
  if (!name || name.length > 80) return { ok: false, error: 'Name the template (up to 80 characters).' };
  if (r.scope !== 'private' && r.scope !== 'team') return { ok: false, error: 'A template is private or team.' };
  if (!Array.isArray(r.stages) || !r.stages.length) return { ok: false, error: 'A template needs at least one stage.' };
  if (r.stages.length > 20) return { ok: false, error: 'A template has at most 20 stages.' };
  const stages: TemplateStage[] = [], seen = new Set<string>();
  for (const [i, s] of (r.stages as unknown[]).entries()) {
    const o = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>, stage = str(o.name), n = i + 1;
    if (!stage || stage.length > 40) return { ok: false, error: `Stage ${n} needs a name of up to 40 characters.` };
    if (stage.includes(':')) return { ok: false, error: `Stage ${n}'s name cannot contain a colon.` };
    if (seen.has(stage.toLowerCase())) return { ok: false, error: `The stage "${stage}" is named twice.` };
    seen.add(stage.toLowerCase());
    const tickets = Array.isArray(o.tickets) ? o.tickets.map(str).filter(Boolean) : [];
    if (!tickets.length || tickets.length > 50 || tickets.some(t => t.length > 200 || t.includes('\n'))) return { ok: false, error: `Stage ${n} needs 1 to 50 tickets of one line each.` };
    stages.push({ name: stage, tickets });
  }
  return { ok: true, template: { name, scope: r.scope, stages } };
}

/** The template as the split form's lines. */
export function templateLines(t: StageTemplate): string {
  return t.stages.flatMap(s => s.tickets.map(x => `${s.name}: ${x}`)).join('\n');
}

/** The split form's lines read back into stages, for saving what was typed. Lines without a stage are refused by validateTemplate. */
export function linesToStages(text: string): TemplateStage[] {
  const out: TemplateStage[] = [];
  for (const row of text.split('\n').map(l => l.trim()).filter(Boolean)) {
    const m = /^([^:]{1,40}):\s*(.+)$/.exec(row), stage = m ? m[1]!.trim() : '', title = m ? m[2]!.trim() : row;
    const last = out[out.length - 1];
    if (last && last.name === stage) last.tickets.push(title); else out.push({ name: stage, tickets: [title] });
  }
  return out;
}

/** What applying it will create, in words, before anything is created. */
export function previewTemplate(t: StageTemplate): string[] {
  return t.stages.map((s, i) => `Stage ${i + 1}, ${s.name}: ${s.tickets.length} ticket${s.tickets.length === 1 ? '' : 's'}${s.tickets.length > 1 ? ' side by side' : ''}, ${i ? `after stage ${i}` : 'starts first'}`);
}

/** Fills the form; `replaces` is true when lines someone typed would be lost, so the form asks first. */
export function applyTemplate(current: string, t: StageTemplate): { lines: string; replaces: boolean } {
  const lines = templateLines(t);
  return { lines, replaces: current.trim() !== '' && current.trim() !== lines };
}

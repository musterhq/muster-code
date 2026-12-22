/**
 * Conflicting findings (Agensh issue 63). Workers cite what they found as `Finding: <source> | <key> = <value>`. When two tickets
 * report different values for the same source and key, both stay in their evidence, both tickets are marked conflicted, and neither
 * can be approved until a person records which value stands. Nothing here chooses, averages or merges: a decision exists only as
 * a `Resolution:` line a human wrote into the approval note, with a reason, and a ticket whose own finding differs from that decision
 * cannot be approved at all (it has to be sent back and corrected).
 */
export interface Finding { source: string; key: string; value: string }
export interface TaskConflict { source: string; key: string; values: { value: string; taskIds: string[] }[] }
export interface Participant { id: string; state: string; evidence: string[] }

const FINDING = /^Finding:\s*(.{1,200}?)\s*\|\s*(.{1,100}?)\s*=\s*(.{1,300}?)\s*$/;
const RESOLUTION = /^Resolution:\s*(.{1,200}?)\s*\|\s*(.{1,100}?)\s*=\s*(.{1,300}?)\s+(?:--|—|because)\s+(\S.{2,})$/;
const squash = (text: string) => text.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
/** Values compare as numbers when both are numbers ("46" equals "46.0"), otherwise as case- and space-insensitive text. */
export function sameValue(a: string, b: string): boolean {
  const [x, y] = [a, b].map(v => v.replace(/,/g, '').trim());
  if (/^-?\d+(\.\d+)?$/.test(x!) && /^-?\d+(\.\d+)?$/.test(y!)) return Number(x) === Number(y);
  return squash(a) === squash(b);
}
const id = (f: { source: string; key: string }) => `${squash(f.source)}\u0000${squash(f.key)}`;

/** Findings in the evidence generation that is still current (after the last reviewer "Changes requested:" marker). */
export function currentFindings(evidence: string[], marker: string): Finding[] {
  const current = evidence.slice(evidence.findLastIndex(e => e.startsWith(marker)) + 1);
  return current.flatMap(entry => { const m = FINDING.exec(entry.replace(/\s*\n\s*/g, ' ')); return m ? [{ source: m[1]!, key: m[2]!, value: m[3]! }] : []; });
}

/** Every disagreement across the given tickets, keyed by the tickets that take part in it. */
export function conflictsAmong(tasks: Participant[], marker: string): Map<string, TaskConflict[]> {
  const groups = new Map<string, { source: string; key: string; values: { value: string; taskIds: Set<string> }[] }>();
  for (const task of tasks) for (const f of currentFindings(task.evidence, marker)) {
    const group = groups.get(id(f)) ?? { source: f.source, key: f.key, values: [] };
    groups.set(id(f), group);
    const entry = group.values.find(v => sameValue(v.value, f.value)) ?? (group.values.push({ value: f.value, taskIds: new Set() }), group.values.at(-1)!);
    entry.taskIds.add(task.id);
  }
  const out = new Map<string, TaskConflict[]>();
  for (const group of groups.values()) {
    if (group.values.length < 2) continue;
    const conflict: TaskConflict = { source: group.source, key: group.key, values: group.values.map(v => ({ value: v.value, taskIds: [...v.taskIds] })) };
    for (const taskId of new Set(group.values.flatMap(v => [...v.taskIds]))) {
      const task = tasks.find(t => t.id === taskId)!;
      if (task.state === 'verified') continue; // an approved ticket is history; the newcomer is the one that has to be reconciled
      out.set(taskId, [...(out.get(taskId) ?? []), conflict]);
    }
  }
  return out;
}

export function resolutions(notes: string): (Finding & { reason: string })[] {
  return notes.split('\n').flatMap(line => { const m = RESOLUTION.exec(line.trim()); return m ? [{ source: m[1]!, key: m[2]!, value: m[3]!, reason: m[4]! }] : []; });
}

/** Why this ticket cannot be approved yet; empty when every conflict it takes part in has been decided in its favour. */
export function blockers(own: Finding[], conflicts: TaskConflict[], notes: string): string[] {
  const decided = resolutions(notes);
  return conflicts.flatMap(c => {
    const label = `${c.source} | ${c.key}: ${c.values.map(v => v.value).join(' vs ')}`;
    const decision = decided.find(r => id(r) === id(c));
    if (!decision) return [`Conflicting findings need a human decision (${label}). Write "Resolution: ${c.source} | ${c.key} = <value> because <reason>" in the approval note.`];
    if (!c.values.some(v => sameValue(v.value, decision.value))) return [`The decision for ${c.source} | ${c.key} names a value no ticket reported (${decision.value}).`];
    const mine = own.find(f => id(f) === id(c));
    if (mine && !sameValue(mine.value, decision.value)) return [`This ticket reports ${mine.value} for ${c.source} | ${c.key}, but the decision is ${decision.value}: send it back for correction instead of approving it.`];
    return [];
  });
}

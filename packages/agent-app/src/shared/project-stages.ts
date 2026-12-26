type DependencyTicket = { id: string; dependencies: readonly string[] };

/** Dependency stages: stage 1 has no dependencies, every other ticket sits one stage after its latest dependency. */
export function stagesOf(tasks: DependencyTicket[]): Map<string, number> {
  const by = new Map(tasks.map(t => [t.id, t])), memo = new Map<string, number>();
  const level = (t: DependencyTicket, seen: Set<string>): number => {
    const hit = memo.get(t.id); if (hit) return hit;
    if (seen.has(t.id)) return 1;
    seen.add(t.id);
    const n = 1 + Math.max(0, ...t.dependencies.map(d => by.get(d)).filter((d): d is DependencyTicket => Boolean(d)).map(d => level(d, seen)));
    memo.set(t.id, n); return n;
  };
  for (const t of tasks) level(t, new Set());
  return memo;
}

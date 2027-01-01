/** Limits for unattended (24/7) agent runs, shared by the runtime that enforces them and the screens that show them. */
export interface UnattendedLimits {
  turnsPerHour: number;
  turnsPerDay: number;
  usdPerDay: number;
  /** Minutes an approval or question raised by an unattended run waits before the run is cancelled. */
  approvalMinutes: number;
  /** This many failed automatic runs inside `breakerWindowMinutes` pause the wake path. */
  breakerFailures: number;
  breakerWindowMinutes: number;
  /** Fatigue: this many failed automatic runs in a row (a success starts the count again), however far apart, pause the agent the same way. */
  fatigueFailures: number;
}
/** Conservative on purpose: a personal agent answering a busy inbox stays well inside these; raising them is one owner edit. */
export const DEFAULT_LIMITS: UnattendedLimits = { turnsPerHour: 6, turnsPerDay: 40, usdPerDay: 5, approvalMinutes: 30, breakerFailures: 3, breakerWindowMinutes: 60, fatigueFailures: 5 };
const BOUNDS: Record<keyof UnattendedLimits, [number, number]> = {
  turnsPerHour: [1, 1000], turnsPerDay: [1, 10_000], usdPerDay: [0.01, 10_000], approvalMinutes: [1, 24 * 60], breakerFailures: [1, 50], breakerWindowMinutes: [1, 24 * 60], fatigueFailures: [3, 20],
};
export const HOUR_MS = 3_600_000, DAY_MS = 24 * HOUR_MS;

/** #1294: the turn caps never fight the schedule. An automation that fires `perHour` times an hour on its own gets at least
 *  one turn an hour more than that (and the matching day), so no scheduled firing is held by a default the owner never chose. */
export function scheduleDefaults(perHour: number | undefined): UnattendedLimits {
  const needed = perHour && Number.isFinite(perHour) && perHour > 0 ? Math.ceil(perHour) + 1 : 0;
  if (needed <= DEFAULT_LIMITS.turnsPerHour) return { ...DEFAULT_LIMITS };
  const turnsPerHour = Math.min(BOUNDS.turnsPerHour[1], needed);
  return { ...DEFAULT_LIMITS, turnsPerHour, turnsPerDay: Math.min(BOUNDS.turnsPerDay[1], Math.max(DEFAULT_LIMITS.turnsPerDay, turnsPerHour * 24)) };
}
/** The stored (partial) limits with the defaults filled in. Anything out of range or not a number falls back to the default.
 *  `perHour` is how often the automation's own schedule fires in an hour; the turn caps the owner did not set follow it. */
export function limitsOf(value: unknown, perHour?: number): UnattendedLimits {
  const v = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const out = scheduleDefaults(perHour);
  for (const key of Object.keys(BOUNDS) as Array<keyof UnattendedLimits>) {
    const n = v[key], [min, max] = BOUNDS[key];
    if (typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max) out[key] = key === 'usdPerDay' ? Math.round(n * 100) / 100 : Math.floor(n);
  }
  return out;
}
/** The turn caps whose default follows the schedule (#1294): a value the owner set is kept as set, even when it equals the plain default. */
const SCHEDULED: ReadonlySet<keyof UnattendedLimits> = new Set(['turnsPerHour', 'turnsPerDay']);
/** Only what the owner changed is stored, so a later change of the defaults reaches everyone who never set a value. */
export function storedLimits(value: unknown): Partial<UnattendedLimits> | undefined {
  const v = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const out: Partial<UnattendedLimits> = {};
  for (const key of Object.keys(BOUNDS) as Array<keyof UnattendedLimits>) {
    if (typeof v[key] !== 'number') continue;
    const [min, max] = BOUNDS[key], n = v[key] as number;
    if (SCHEDULED.has(key)) { if (Number.isFinite(n) && n >= min && n <= max) out[key] = Math.floor(n); continue; }
    const effective = limitsOf({ [key]: v[key] })[key];
    if (effective !== DEFAULT_LIMITS[key]) out[key] = effective;
  }
  return Object.keys(out).length ? out : undefined;
}

export type HoldKind = 'turns-hour' | 'turns-day' | 'spend-day' | 'breaker';
export interface SafetyHold { kind: HoldKind; reason: string; fix: string; /** ISO time the window frees up; absent for the breaker, which waits for the owner. */ resetsAt?: string }


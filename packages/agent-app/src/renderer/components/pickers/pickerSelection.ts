/**
 * #1331: the pick helpers shared by every pick-many menu (pull request labels and reviewers, issue labels and assignees).
 * Pure, so they are unit-tested without a DOM. Names compare without case, as the host's do.
 *
 * Portions derived from T3 Code (packages/client-runtime/src/pull-request-selection.ts at 62a7f1bc), Copyright (c) 2026
 * T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md; the full license text is in licenses/t3code-MIT.txt.
 */
import {foldSearch} from '../pulls/pullRequestList.logic.ts';

/** True when `query` is empty or one of `fields` contains it, ignoring case and accents. */
export function candidateMatches(query: string, ...fields: ReadonlyArray<string | null | undefined>): boolean {
  const needle = foldSearch(query.trim());
  return !needle || fields.some(field => field != null && foldSearch(field).includes(needle));
}

/** The names picked so far, flipped by one toggle. */
export function togglePick(picked: ReadonlyArray<string>, name: string): string[] {
  const key = name.toLowerCase();
  return picked.some(item => item.toLowerCase() === key) ? picked.filter(item => item.toLowerCase() !== key) : [...picked, name];
}

/** What to add and remove to go from `current` to `picked`; null when they are the same names. */
export function pickerChanges(current: ReadonlyArray<string>, picked: ReadonlyArray<string>): {add: string[]; remove: string[]} | null {
  const had = new Set(current.map(name => name.toLowerCase())), want = new Set(picked.map(name => name.toLowerCase()));
  const add = picked.filter(name => !had.has(name.toLowerCase())), remove = current.filter(name => !want.has(name.toLowerCase()));
  return add.length || remove.length ? {add, remove} : null;
}

/** The names to write when a picker closes, or null when they equal what the subject has. */
export function pickerWrite(current: ReadonlyArray<string>, picked: ReadonlyArray<string>): string[] | null {
  return pickerChanges(current, picked) === null ? null : [...picked];
}

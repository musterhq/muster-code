/**
 * #1331: the searchable pick-many menu shared by the pull request label and reviewer pickers (part 5) and meant for the
 * issue label and assignee pickers (part 3): a trigger button, a search box, the candidates with a tick on each picked one,
 * and the loading, failed, empty, no-match and "more exist" rows. Picks are collected while the menu is open; the caller
 * writes the difference once when it closes (`pickerWrite`).
 *
 * Portions derived from T3 Code (apps/web/src/components/pullRequest/PullRequestCandidatePicker.tsx and the pick helpers of
 * packages/client-runtime/src/pull-request-selection.ts at 62a7f1bc), Copyright (c) 2026 T3 Tools Inc., MIT License.
 * See THIRD_PARTY_NOTICES.md; the full license text is in licenses/t3code-MIT.txt.
 */
import React, {useEffect, useState, type ReactNode} from 'react';
import {Menu} from '@base-ui/react/menu';
import {Loader2} from 'lucide-react';
import {cleanIpcError} from '../resourceErrors';
import {foldSearch} from '../pulls/pullRequestList.logic';
import '../pulls/pulls.css';
import './candidate-picker.css';

/** True when `query` is empty or one of `fields` contains it, ignoring case and accents. */
export function candidateMatches(query: string, ...fields: ReadonlyArray<string | null | undefined>): boolean {
  const needle = foldSearch(query.trim());
  return !needle || fields.some(field => field != null && foldSearch(field).includes(needle));
}

/** The names picked so far, flipped by one toggle. Names compare without case, as the host's do. */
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

/** A read made when the picker first opens, kept per `key` while it succeeded; a failed read is asked again on the next open. */
export function usePickerCandidates<T>(key: string, open: boolean, load: () => Promise<T>): {data: T | null; error: string | null; pending: boolean} {
  const [answer, setAnswer] = useState<{data: T | null; error: string | null; pending: boolean; key: string} | null>(null);
  const held = answer?.key === key && answer.error === null;
  useEffect(() => {
    if (!open || held) return;
    let live = true;
    setAnswer({data: null, error: null, pending: true, key});
    load().then(data => { if (live) setAnswer({data, error: null, pending: false, key}); },
      cause => { if (live) setAnswer({data: null, error: cleanIpcError(cause) || 'The host did not answer.', pending: false, key}); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per key while open
  }, [open, key]);
  return answer?.key === key ? answer : {data: null, error: null, pending: open};
}

export interface CandidatePickerProps {
  icon: ReactNode; label: string; allowed: boolean; disabledReason: string;
  open: boolean; onOpenChange: (open: boolean) => void;
  query: string; onQuery: (query: string) => void; searchLabel: string;
  pending: boolean; error: string | null; errorLabel: string;
  empty: boolean; emptyLabel: string; noMatch: boolean; noMatchLabel: string;
  truncated: boolean; truncatedLabel: string;
  /** Extra class on the trigger, for the surface it sits on. */
  triggerClassName?: string;
  children: ReactNode;
}

export function CandidatePicker({icon, label, allowed, disabledReason, open, onOpenChange, query, onQuery, searchLabel, pending, error, errorLabel, empty, emptyLabel, noMatch, noMatchLabel, truncated, truncatedLabel, triggerClassName = '', children}: CandidatePickerProps): React.ReactElement {
  // Our own matching, not the menu's: the filter provider with no filter keeps every row the caller passes.
  return <Menu.FilterProvider filter={null}><Menu.Root open={open} onOpenChange={next => onOpenChange(next)}>
    <Menu.Trigger className={`candidate-picker-trigger ${triggerClassName}`.trim()} aria-label={label} title={allowed ? label : disabledReason} disabled={!allowed}>{icon}</Menu.Trigger>
    <Menu.Portal><Menu.Positioner side="bottom" align="start" sideOffset={4} className="ui-menu-positioner">
      <Menu.Popup className="ui-menu pulls-menu candidate-picker" aria-label={label}>
        <Menu.Input className="pulls-menu-search" autoFocus value={query} onChange={event => onQuery(event.currentTarget.value)} placeholder={searchLabel} aria-label={searchLabel}/>
        <Menu.List>
          {pending ? <Menu.Item disabled><Loader2 size={13} className="is-spinning" aria-hidden="true"/><span>Loading…</span></Menu.Item>
            : error !== null ? <Menu.Item disabled className="candidate-picker-error" title={error}><span className="candidate-picker-error-text">{errorLabel} {error}</span></Menu.Item>
              : empty ? <Menu.Item disabled>{emptyLabel}</Menu.Item>
                : noMatch ? <Menu.Item disabled>{noMatchLabel}</Menu.Item> : children}
          {truncated && !pending && error === null ? <Menu.Item disabled className="candidate-picker-note">{truncatedLabel}</Menu.Item> : null}
        </Menu.List>
      </Menu.Popup>
    </Menu.Positioner></Menu.Portal>
  </Menu.Root></Menu.FilterProvider>;
}

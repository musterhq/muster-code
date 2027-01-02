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
import '../pulls/pulls.css';
import './candidate-picker.css';

export {candidateMatches, pickerChanges, pickerWrite, togglePick} from './pickerSelection';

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
  /** The trigger's class, for the surface it sits on (the issue panel keeps its own icon button). */
  triggerClassName?: string;
  children: ReactNode;
}

export function CandidatePicker({icon, label, allowed, disabledReason, open, onOpenChange, query, onQuery, searchLabel, pending, error, errorLabel, empty, emptyLabel, noMatch, noMatchLabel, truncated, truncatedLabel, triggerClassName = 'candidate-picker-trigger', children}: CandidatePickerProps): React.ReactElement {
  // Our own matching, not the menu's: the filter provider with no filter keeps every row the caller passes.
  return <Menu.FilterProvider filter={null}><Menu.Root open={open} onOpenChange={next => onOpenChange(next)}>
    <Menu.Trigger className={triggerClassName} aria-label={label} title={allowed ? label : disabledReason} disabled={!allowed}>{icon}</Menu.Trigger>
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

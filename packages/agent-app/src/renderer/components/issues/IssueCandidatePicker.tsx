/**
 * #1331 Issues screen: the label and assignee pickers of the issue panel. A searchable menu of the repository's labels
 * (colour dot, description, tick when applied) or assignable people (avatar, tick when assigned). Picks are collected while
 * the menu is open and written once when it closes; a failed write puts the issue's own values back and says why.
 *
 * Portions derived from T3 Code (IssueLabelPicker and IssueAssigneePicker of apps/web/src/components/issue/IssueDetailPanel.tsx
 * and apps/web/src/components/pullRequest/PullRequestCandidatePicker.tsx at 62a7f1bc), Copyright (c) 2026 T3 Tools Inc.,
 * MIT License. See THIRD_PARTY_NOTICES.md.
 */
import React, {useEffect, useState, type ReactNode} from 'react';
import {Menu} from '@base-ui/react/menu';
import {Check, Loader2, Tag, UserPlus} from 'lucide-react';
import type {IssueCandidates, PullRequestActor, PullRequestLabel} from '../../../shared/domains/github-protocol';
import {invoke} from '../../bridge';
import {cleanIpcError} from '../resourceErrors';
import {foldSearch, pullRequestLabelColor} from '../pulls/pullRequestList.logic';
import {PullRequestActorAvatar} from '../pulls/pullRequestPresentation';
import {pickerWrite, togglePick} from './issueList.logic';
import {issueFailure} from './issueToasts';

const matches = (query: string, ...fields: ReadonlyArray<string | null | undefined>) => {
  const needle = foldSearch(query.trim());
  return !needle || fields.some(field => field != null && foldSearch(field).includes(needle));
};

/** The repository's labels and people, read when a picker first opens (and again after a failed read). */
function useCandidates(folderId: string, open: boolean) {
  const [answer, setAnswer] = useState<{data: IssueCandidates | null; error: string | null; pending: boolean; folderId: string} | null>(null);
  const held = answer?.folderId === folderId && answer.error === null;
  useEffect(() => {
    if (!open || held) return;
    let live = true;
    setAnswer({data: null, error: null, pending: true, folderId});
    invoke('github.issue.candidates', {folderId}).then(data => { if (live) setAnswer({data, error: null, pending: false, folderId}); },
      cause => { if (live) setAnswer({data: null, error: cleanIpcError(cause), pending: false, folderId}); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once per folder while open
  }, [open, folderId]);
  return answer?.folderId === folderId ? answer : {data: null, error: null, pending: open, folderId};
}

function PickerShell({icon, label, allowed, disabledReason, open, onOpenChange, query, onQuery, searchLabel, pending, error, errorLabel, empty, emptyLabel, noMatch, noMatchLabel, truncated, truncatedLabel, children}: {
  icon: ReactNode; label: string; allowed: boolean; disabledReason: string; open: boolean; onOpenChange: (open: boolean) => void;
  query: string; onQuery: (query: string) => void; searchLabel: string; pending: boolean; error: string | null; errorLabel: string;
  empty: boolean; emptyLabel: string; noMatch: boolean; noMatchLabel: string; truncated: boolean; truncatedLabel: string; children: ReactNode;
}) {
  return <Menu.FilterProvider filter={null}><Menu.Root open={open} onOpenChange={next => onOpenChange(next)}>
    <Menu.Trigger className="icon-button issue-picker-trigger" aria-label={label} title={allowed ? label : disabledReason} disabled={!allowed}>{icon}</Menu.Trigger>
    <Menu.Portal><Menu.Positioner side="bottom" align="start" sideOffset={4} className="ui-menu-positioner">
      <Menu.Popup className="ui-menu pulls-menu issue-picker">
          <Menu.Input className="pulls-menu-search" autoFocus value={query} onChange={event => onQuery(event.currentTarget.value)} placeholder={searchLabel} aria-label={searchLabel}/>
          <Menu.List>
            {pending ? <Menu.Item disabled><Loader2 size={13} className="is-spinning" aria-hidden="true"/><span>Loading…</span></Menu.Item>
              : error !== null ? <Menu.Item disabled title={error}>{errorLabel}</Menu.Item>
                : empty ? <Menu.Item disabled>{emptyLabel}</Menu.Item>
                  : noMatch ? <Menu.Item disabled>{noMatchLabel}</Menu.Item> : children}
            {truncated && !pending && error === null ? <Menu.Item disabled className="issue-picker-note">{truncatedLabel}</Menu.Item> : null}
          </Menu.List>
      </Menu.Popup>
    </Menu.Positioner></Menu.Portal>
  </Menu.Root></Menu.FilterProvider>;
}

export function IssueLabelPicker({folderId, number, labels, allowed, disabledReason, onChanged}: {
  folderId: string; number: number; labels: ReadonlyArray<PullRequestLabel>; allowed: boolean; disabledReason: string;
  onChanged: (labels: PullRequestLabel[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const candidates = useCandidates(folderId, open);
  const known = candidates.data?.labels ?? [];
  // A label the host's first page lacks still shows, so it can be taken off.
  const all = [...labels.filter(label => !known.some(item => item.name.toLowerCase() === label.name.toLowerCase())), ...known];
  const shown = all.filter(label => matches(query, label.name, label.description));
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) { setPicked(labels.map(label => label.name)); setQuery(''); return; }
    const write = pickerWrite(labels.map(label => label.name), picked);
    if (write === null) return;
    invoke('github.issue.labels', {folderId, number, labels: write}).then(answer => onChanged(answer.labels), cause => issueFailure('Could not change labels', cause));
  };
  const selected = new Set(picked.map(name => name.toLowerCase()));
  return <PickerShell icon={<Tag size={14}/>} label="Change labels" allowed={allowed} disabledReason={disabledReason} open={open} onOpenChange={onOpenChange}
    query={query} onQuery={setQuery} searchLabel="Search labels" pending={candidates.pending} error={candidates.error} errorLabel="The labels could not be read."
    empty={all.length === 0} emptyLabel="This tracker has no labels." noMatch={shown.length === 0} noMatchLabel="No label matches that."
    truncated={candidates.data?.truncated === true} truncatedLabel="More labels exist than are listed here.">
    {shown.map(label => {
      const dot = pullRequestLabelColor(label.color);
      const on = selected.has(label.name.toLowerCase());
      return <Menu.CheckboxItem key={label.name.toLowerCase()} checked={on} closeOnClick={false} onCheckedChange={() => setPicked(current => togglePick(current, label.name))}>
        <span aria-hidden="true" className="pulls-label-dot" {...(dot ? {style: {'--label': dot} as React.CSSProperties} : {})}/>
        <span className="pulls-menu-text" dir="auto">{label.name}{label.description ? <span className="issue-picker-description"> · <bdi>{label.description}</bdi></span> : null}</span>
        {on ? <Check size={13} className="pulls-menu-check" aria-label="Applied"/> : null}
      </Menu.CheckboxItem>;
    })}
  </PickerShell>;
}

export function IssueAssigneePicker({folderId, number, assignees, allowed, disabledReason, onChanged}: {
  folderId: string; number: number; assignees: ReadonlyArray<PullRequestActor>; allowed: boolean; disabledReason: string;
  onChanged: (assignees: PullRequestActor[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const candidates = useCandidates(folderId, open);
  const known = candidates.data?.assignees ?? [];
  const all = [...assignees.filter(actor => !known.some(item => item.login.toLowerCase() === actor.login.toLowerCase())), ...known];
  const shown = all.filter(actor => matches(query, actor.login, actor.name));
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) { setPicked(assignees.map(actor => actor.login)); setQuery(''); return; }
    const write = pickerWrite(assignees.map(actor => actor.login), picked);
    if (write === null) return;
    invoke('github.issue.assignees', {folderId, number, assignees: write}).then(answer => onChanged(answer.assignees), cause => issueFailure('Could not change assignees', cause));
  };
  const selected = new Set(picked.map(login => login.toLowerCase()));
  return <PickerShell icon={<UserPlus size={14}/>} label="Change assignees" allowed={allowed} disabledReason={disabledReason} open={open} onOpenChange={onOpenChange}
    query={query} onQuery={setQuery} searchLabel="Search people" pending={candidates.pending} error={candidates.error} errorLabel="The people could not be read."
    empty={all.length === 0} emptyLabel="Nobody can be assigned here." noMatch={shown.length === 0} noMatchLabel="Nobody matches that."
    truncated={candidates.data?.truncated === true} truncatedLabel="More people exist than are listed here.">
    {shown.map(actor => {
      const on = selected.has(actor.login.toLowerCase());
      return <Menu.CheckboxItem key={actor.login.toLowerCase()} checked={on} closeOnClick={false} onCheckedChange={() => setPicked(current => togglePick(current, actor.login))}>
        <PullRequestActorAvatar actor={actor}/>
        <span className="pulls-menu-text">{actor.login}{actor.name ? <span className="issue-picker-description"> · {actor.name}</span> : null}</span>
        {on ? <Check size={13} className="pulls-menu-check" aria-label="Assigned"/> : null}
      </Menu.CheckboxItem>;
    })}
  </PickerShell>;
}

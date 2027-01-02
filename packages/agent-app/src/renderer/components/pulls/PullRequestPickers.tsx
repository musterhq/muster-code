/**
 * #1331 part 5: the pull request's label and reviewer pickers, in the Summary's Labels and Reviewers rows. Each is the shared
 * pick-many menu (components/pickers/CandidatePicker): the repository's labels (colour dot, description, tick when applied),
 * or the people and teams who can be asked for a review (avatar, "team", tick when asked). Picks are written once when the
 * menu closes: labels add first so the row is never empty between writes; reviewers remove first so a host that keeps one
 * reviewer takes the new one. A refusal is a toast on the panel naming who or what could not be changed.
 *
 * Portions derived from T3 Code (apps/web/src/components/pullRequest/PullRequestLabelPicker.tsx and PullRequestReviewerPicker.tsx
 * at 62a7f1bc), Copyright (c) 2026 T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md; the full license text is in
 * licenses/t3code-MIT.txt.
 */
import React, {useState} from 'react';
import {Menu} from '@base-ui/react/menu';
import {Check, Tag, UserPlus} from 'lucide-react';
import type {PullRequestCandidates, PullRequestLabel} from '../../../shared/domains/github-protocol';
import {invoke} from '../../bridge';
import {cleanIpcError} from '../resourceErrors';
import {CandidatePicker, candidateMatches, pickerChanges, togglePick, usePickerCandidates} from '../pickers/CandidatePicker';
import {pullRequestLabelColor} from './pullRequestList.logic';
import {PullRequestActorAvatar} from './pullRequestPresentation';
import {readableFailure} from './pullRequestDetail.logic';

type Fail = (title: string, detail: string) => void;
const list = (names: ReadonlyArray<string>) => names.join(', ');

function useCandidates(folderId: string, number: number, open: boolean) {
  return usePickerCandidates<PullRequestCandidates>(`${folderId}:${number}`, open, () => invoke('github.pr.candidates', {folderId, number}));
}

export function PullRequestLabelPicker({folderId, number, labels, allowed, onChanged, onFailure}: {
  folderId: string; number: number; labels: ReadonlyArray<string>; allowed: boolean;
  onChanged: (labels: PullRequestLabel[]) => void; onFailure: Fail;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const candidates = useCandidates(folderId, number, open);
  const known = candidates.data?.labels ?? [];
  // A label the host's first page lacks still shows, so it can be taken off.
  const all: PullRequestLabel[] = [...labels.filter(name => !known.some(item => item.name.toLowerCase() === name.toLowerCase())).map(name => ({name, color: null})), ...known];
  const shown = all.filter(label => candidateMatches(query, label.name, label.description));
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) { setPicked([...labels]); setQuery(''); return; }
    const changes = pickerChanges(labels, picked);
    if (changes === null) return;
    invoke('github.pr.labels', {folderId, number, labels: picked}).then(answer => onChanged(answer.labels), cause => {
      const title = changes.remove.length === 0 ? `Could not put ${list(changes.add)} on` : changes.add.length === 0 ? `Could not take ${list(changes.remove)} off` : 'Could not change the labels';
      onFailure(title, readableFailure(cleanIpcError(cause), 'The host refused it. Check that you have triage access on this repository.'));
    });
  };
  const selected = new Set(picked.map(name => name.toLowerCase()));
  return <CandidatePicker icon={<Tag size={13} aria-hidden="true"/>} label="Change labels" allowed={allowed} disabledReason="Changing labels needs triage access on this repository"
    open={open} onOpenChange={onOpenChange} query={query} onQuery={setQuery} searchLabel="Search labels"
    pending={candidates.pending} error={candidates.error} errorLabel="The labels could not be read."
    empty={all.length === 0} emptyLabel="This repository has no labels." noMatch={shown.length === 0} noMatchLabel="No label matches that."
    truncated={candidates.data?.truncated === true} truncatedLabel="This repository has more labels than are listed here. Apply the rest on the host.">
    {shown.map(label => {
      const dot = pullRequestLabelColor(label.color);
      const on = selected.has(label.name.toLowerCase());
      return <Menu.CheckboxItem key={label.name.toLowerCase()} checked={on} closeOnClick={false} onCheckedChange={() => setPicked(current => togglePick(current, label.name))}>
        <span aria-hidden="true" className="pulls-label-dot" {...(dot ? {style: {'--label': dot} as React.CSSProperties} : {})}/>
        <span className="pulls-menu-text" dir="auto">{label.name}{label.description ? <span className="candidate-picker-description"> · <bdi>{label.description}</bdi></span> : null}</span>
        {on ? <Check size={13} className="pulls-menu-check" aria-label="Applied"/> : null}
      </Menu.CheckboxItem>;
    })}
  </CandidatePicker>;
}

export function PullRequestReviewerPicker({folderId, number, author, requested, allowed, onChanged, onFailure}: {
  folderId: string; number: number;
  /** The pull request's author: GitHub never takes them as a reviewer. */
  author: string;
  /** People (`login`) and teams (`org/slug`) asked for a review now. */
  requested: ReadonlyArray<string>; allowed: boolean;
  onChanged: () => void; onFailure: Fail;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const candidates = useCandidates(folderId, number, open);
  const known = (candidates.data?.reviewers ?? []).filter(candidate => candidate.login.toLowerCase() !== author.toLowerCase());
  const all = [...requested.filter(login => !known.some(item => item.login.toLowerCase() === login.toLowerCase()))
    .map(login => ({kind: login.includes('/') ? 'team' as const : 'user' as const, login, name: null, avatarUrl: null})), ...known];
  const shown = all.filter(candidate => candidateMatches(query, candidate.login, candidate.name));
  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (next) { setPicked([...requested]); setQuery(''); return; }
    const changes = pickerChanges(requested, picked);
    if (changes === null) return;
    const hint = 'The host refused it. Check that you have write access on this repository, and that they still have access to it.';
    void (async () => {
      let changed = false;
      if (changes.remove.length) {
        try { await invoke('github.pr.removeReviewers', {folderId, number, reviewers: changes.remove}); changed = true; }
        catch (cause) { onFailure(`Could not take back the review request to ${list(changes.remove)}`, readableFailure(cleanIpcError(cause), hint)); }
      }
      if (changes.add.length) {
        try { await invoke('github.pr.requestReview', {folderId, number, reviewers: changes.add}); changed = true; }
        catch (cause) { onFailure(`Could not ask ${list(changes.add)} for a review`, readableFailure(cleanIpcError(cause), hint)); }
      }
      if (changed) onChanged();
    })();
  };
  const selected = new Set(picked.map(login => login.toLowerCase()));
  return <CandidatePicker icon={<UserPlus size={13} aria-hidden="true"/>} label="Request a review" allowed={allowed} disabledReason="Asking someone to review needs write access on this repository"
    open={open} onOpenChange={onOpenChange} query={query} onQuery={setQuery} searchLabel="Search people with access"
    pending={candidates.pending} error={candidates.error} errorLabel="The people with access could not be read."
    empty={all.length === 0} emptyLabel="Nobody else has access to this repository." noMatch={shown.length === 0} noMatchLabel="Nobody with access matches that."
    truncated={candidates.data?.truncated === true} truncatedLabel="This repository has more people with access than are listed here. Ask for the rest on the host.">
    {shown.map(candidate => {
      const on = selected.has(candidate.login.toLowerCase());
      return <Menu.CheckboxItem key={`${candidate.kind}:${candidate.login.toLowerCase()}`} checked={on} closeOnClick={false} onCheckedChange={() => setPicked(current => togglePick(current, candidate.login))}>
        <PullRequestActorAvatar actor={{login: candidate.kind === 'team' ? candidate.login.split('/')[1] ?? candidate.login : candidate.login, avatarUrl: candidate.avatarUrl}}/>
        <span className="pulls-menu-text">{candidate.login}{candidate.name ? <span className="candidate-picker-description"> · {candidate.name}</span> : null}</span>
        {candidate.kind === 'team' ? <span className="candidate-picker-kind">team</span> : null}
        {on ? <Check size={13} className="pulls-menu-check" aria-label="Already asked"/> : null}
      </Menu.CheckboxItem>;
    })}
  </CandidatePicker>;
}

/**
 * #1331 Pull requests screen: one row. Title, number and size on the first line; author, repository, labels, the status
 * word and the time on the second. Ported from an MIT-licensed upstream (see THIRD_PARTY_NOTICES.md); Muster adds the
 * Watching bell and its observation history.
 */
import React, {memo} from 'react';
import {Bell, BellRing, Search} from 'lucide-react';
import type {PullRequestRow as Row} from '../../../shared/domains/github-protocol';
import {agoLabel, exactTime} from '../../relativeTime';
import {PullRequestActorAvatar, PullRequestLabelChip, PullRequestRowGlyph, PullRequestRowStatusWord} from './pullRequestPresentation';
import {pullRequestRowStatus} from './pullRequestList.logic';
import type {Watch} from './watches';

const LABEL_SLOTS = 2;

function PullRequestRowLabels({labels}: {labels: Row['labels']}) {
  if (labels.length === 0) return null;
  const shown = labels.slice(0, LABEL_SLOTS);
  return <span className="pulls-row-labels">
    {shown.map((label, index) => <PullRequestLabelChip key={label.name} label={label}>
      {index === shown.length - 1 && labels.length > shown.length ? <span className="pulls-label-more">+{labels.length - shown.length}</span> : null}
    </PullRequestLabelChip>)}
  </span>;
}

export function PullRequestRowAuthor({actor}: {actor: Row['author']}) {
  const login = actor?.login ?? 'ghost';
  return <span className="pulls-row-author" title={actor?.name && actor.name !== login ? `${actor.name} (@${login})` : login}>
    <PullRequestActorAvatar actor={actor}/><span className="pulls-row-author-name">{login}</span>
  </span>;
}

export interface PullRequestRowWatch {
  watched: boolean;
  disabled: boolean;
  failed: boolean;
  history?: Watch | undefined;
  onToggle: () => void;
}

function PullRequestRowImpl({entry, selected, showRepository, matchedElsewhere, watch, onSelect, onIntent}: {
  entry: Row;
  selected: boolean;
  showRepository: boolean;
  matchedElsewhere?: boolean;
  watch?: PullRequestRowWatch | undefined;
  onSelect: (entry: Row) => void;
  /** The row the pointer or focus rests on, or null when it leaves. */
  onIntent?: (entry: Row | null) => void;
}) {
  const status = pullRequestRowStatus(entry);
  const time = entry.updatedAt ? agoLabel(entry.updatedAt) : '';
  const bell = watch ? (watch.watched ? `Stop watching #${entry.number}` : `Watch #${entry.number}`) : '';
  return <div className="pulls-row-item" data-selected={selected || undefined}>
    <div className="pulls-row">
      <button type="button" className="pulls-row-main" aria-current={selected ? 'true' : undefined} data-pull-request={`${entry.repository}#${entry.number}`}
        onClick={() => onSelect(entry)}
        onPointerEnter={() => onIntent?.(entry)}
        onPointerLeave={event => { if (event.currentTarget !== document.activeElement) onIntent?.(null); }}
        onFocus={() => onIntent?.(entry)}
        onBlur={event => { if (!event.currentTarget.matches(':hover')) onIntent?.(null); }}>
        <PullRequestRowGlyph entry={entry}/>
        <span className="pulls-row-lines">
          <span className="pulls-row-title-line">
            <span className="pulls-row-title" dir="auto">{entry.title}</span>
            <span className="pulls-row-number">#{entry.number}</span>
            {entry.additions + entry.deletions > 0 && <span className="pulls-row-stat" aria-label={`${entry.additions} added, ${entry.deletions} removed`}>
              <span className="pulls-add">+{entry.additions}</span> <span className="pulls-del">−{entry.deletions}</span>
            </span>}
          </span>
          <span className="pulls-row-meta">
            {matchedElsewhere && <span className="pulls-row-matched" title="Matched in the description"><Search size={11} aria-hidden="true"/><span>matched in the description</span></span>}
            {entry.author && <PullRequestRowAuthor actor={entry.author}/>}
            {showRepository && <span className="pulls-row-repo">{entry.repository}</span>}
            <PullRequestRowLabels labels={entry.labels}/>
            <span className="pulls-row-meta-status">
              {status && <PullRequestRowStatusWord status={status}/>}
              {time && <time dateTime={entry.updatedAt} title={exactTime(entry.updatedAt)}>{time}</time>}
            </span>
          </span>
        </span>
      </button>
      {watch && <button type="button" className="icon-button pulls-row-bell" aria-pressed={watch.watched} title={bell} aria-label={bell} disabled={!watch.watched && watch.disabled} onClick={watch.onToggle}>
        {watch.watched ? <BellRing size={15}/> : <Bell size={15}/>}
      </button>}
    </div>
    {watch?.watched && <>
      {watch.failed && <small className="pulls-watch-note" role="alert">Refresh failed. Last observation retained.</small>}
      {watch.history?.entries.length ? <details className="pr-observations">
        <summary>{watch.history.entries[0]!.checks} · {watch.history.entries[0]!.reviews}</summary>
        <ol>{watch.history.entries.map(item => <li key={item.at}>
          <time dateTime={item.at}>{exactTime(item.at)}</time>
          <span>{item.state} · {item.sha.slice(0, 7)} · {item.checks} · {item.reviews}</span>
        </li>)}</ol>
      </details> : !watch.failed && <small className="pulls-watch-note">Checking reviews and CI…</small>}
    </>}
  </div>;
}

export const PullRequestRow = memo(PullRequestRowImpl);

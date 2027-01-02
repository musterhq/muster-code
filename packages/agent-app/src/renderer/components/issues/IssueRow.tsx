/**
 * #1331 Issues screen: one row, in the pull request list's shape. State glyph, then title and number over author,
 * repository and labels; assignee avatars, the comment count and the time on the right.
 *
 * Portions derived from T3 Code (apps/web/src/components/issue/IssueRow.tsx at 62a7f1bc), Copyright (c) 2026 T3 Tools Inc.,
 * MIT License. See THIRD_PARTY_NOTICES.md.
 */
import React, {memo} from 'react';
import {MessageSquare} from 'lucide-react';
import type {IssueRow as Row} from '../../../shared/domains/github-protocol';
import {agoLabel, exactTime} from '../../relativeTime';
import {PullRequestActorAvatar, PullRequestLabelChip} from '../pulls/pullRequestPresentation';
import {PullRequestRowAuthor} from '../pulls/PullRequestRow';
import {IssueStateGlyph} from './issuePresentation';

const LABEL_SLOTS = 3;
const AVATAR_SLOTS = 3;

function IssueRowImpl({entry, selected, showRepository, onSelect, onIntent}: {
  entry: Row;
  selected: boolean;
  /** Only when the group spans more than one repository, where the number alone is ambiguous. */
  showRepository: boolean;
  onSelect: (entry: Row) => void;
  onIntent?: (entry: Row | null) => void;
}) {
  const time = entry.updatedAt ? agoLabel(entry.updatedAt) : '';
  const labels = entry.labels.slice(0, LABEL_SLOTS);
  return <div className="pulls-row-item" data-selected={selected || undefined}>
    <div className="pulls-row">
      <button type="button" className="pulls-row-main" aria-current={selected ? 'true' : undefined} data-issue={`${entry.repository}#${entry.number}`}
        onClick={() => onSelect(entry)}
        onPointerEnter={() => onIntent?.(entry)}
        onPointerLeave={event => { if (event.currentTarget !== document.activeElement) onIntent?.(null); }}
        onFocus={() => onIntent?.(entry)}
        onBlur={event => { if (!event.currentTarget.matches(':hover')) onIntent?.(null); }}>
        <span className="pulls-row-glyph"><IssueStateGlyph state={entry.state}/></span>
        <span className="pulls-row-lines">
          <span className="pulls-row-title-line">
            <span className="pulls-row-title" dir="auto">{entry.title}</span>
            <span className="pulls-row-number">#{entry.number}</span>
            <span className="issues-row-aside">
              {entry.assignees.length > 0 && <span className="issues-row-assignees" aria-label={`Assigned to ${entry.assignees.map(actor => actor.login).join(', ')}`}>
                {entry.assignees.slice(0, AVATAR_SLOTS).map(actor => <PullRequestActorAvatar key={actor.login} actor={actor} className="is-stacked"/>)}
              </span>}
              {entry.commentCount > 0 && <span className="issues-row-comments" aria-label={entry.commentCount === 1 ? '1 comment' : `${entry.commentCount} comments`}>
                <MessageSquare size={12} aria-hidden="true"/>{entry.commentCount}
              </span>}
            </span>
          </span>
          <span className="pulls-row-meta">
            {entry.author && <PullRequestRowAuthor actor={entry.author}/>}
            {showRepository && <span className="pulls-row-repo">{entry.repository}</span>}
            {labels.length > 0 && <span className="pulls-row-labels">
              {labels.map((label, index) => <PullRequestLabelChip key={label.name} label={label}>
                {index === labels.length - 1 && entry.labels.length > labels.length ? <span className="pulls-label-more">+{entry.labels.length - labels.length}</span> : null}
              </PullRequestLabelChip>)}
            </span>}
            <span className="pulls-row-meta-status">
              {time && <time dateTime={entry.updatedAt} title={exactTime(entry.updatedAt)}>{time}</time>}
            </span>
          </span>
        </span>
      </button>
    </div>
  </div>;
}

export const IssueRow = memo(IssueRowImpl);

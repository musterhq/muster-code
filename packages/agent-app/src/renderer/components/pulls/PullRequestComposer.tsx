/**
 * #1331 part 5: the pull request composer, a button at the bottom right of the detail view that opens a box for a plain
 * comment or a review (Comment, Approve or Request changes). The header's Review control opens it on the review side.
 * - #1317 is kept: on your own pull request GitHub only takes a comment, so the review offers Comment alone and says why.
 * - The review is pinned to the head on screen (`expectedHeadSha`): while newer commits wait it says which commit it applies
 *   to, and a head that moved before the click is refused by the runtime instead of being reviewed unseen. A refusal is a
 *   toast, the panel re-reads the pull request (which then shows "New commits were pushed") and the draft stays.
 * - Drafts outlive closing the box and switching pull requests for this session; a failure never clears one.
 *
 * Portions derived from T3 Code (apps/web/src/components/pullRequest/PullRequestComposer.tsx, PullRequestCommentForm.tsx and
 * PullRequestReviewForm.tsx at 62a7f1bc), Copyright (c) 2026 T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md; the full
 * license text is in licenses/t3code-MIT.txt.
 */
import React, {useRef, useState} from 'react';
import {Popover} from '@base-ui/react/popover';
import {Menu} from '@base-ui/react/menu';
import {Check, ChevronDown, CircleX, MessageSquare, Send, TriangleAlert, X} from 'lucide-react';
import type {GitHubReviewEvent} from '../../../shared/domains/github-protocol';
import type {ForgeTerms} from '../../../shared/forge';
import {invoke} from '../../bridge';
import {notifySuccess} from '../../store';
import {reviewEvents} from '../../pullRequestReview';
import {cleanIpcError} from '../resourceErrors';
import {readableFailure} from './pullRequestDetail.logic';
import {trimCommentBody} from './pullRequestTimeline.logic';

type Fail = (title: string, detail: string) => void;
type Mode = 'comment' | 'review';

/** Session drafts per pull request: the comment, the review summary and the chosen verdict. */
const drafts = new Map<string, {comment: string; summary: string; verdict: GitHubReviewEvent}>();
const draftFor = (key: string) => drafts.get(key) ?? {comment: '', summary: '', verdict: 'COMMENT' as GitHubReviewEvent};
/** Test seam: forget every draft. */
export function resetComposerDrafts(): void { drafts.clear(); }

const VERDICT_ICON: Record<GitHubReviewEvent, React.ReactNode> = {
  COMMENT: <MessageSquare size={12} aria-hidden="true"/>, APPROVE: <Check size={12} aria-hidden="true"/>, REQUEST_CHANGES: <CircleX size={12} aria-hidden="true"/>,
};
const VERDICT_SENT: Record<GitHubReviewEvent, string> = {COMMENT: 'Review submitted', APPROVE: 'Review submitted', REQUEST_CHANGES: 'Changes requested'};
const submitShortcut = (event: React.KeyboardEvent) => event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey;

export function PullRequestComposer({folderId, number, headSha, newHead, own, reviews, terms, openReviewRequest, onCommented, onReviewSubmitted, onFailure}: {
  folderId: string; number: number;
  /** The head on screen: a review is pinned to it. */
  headSha: string;
  /** A newer head the reader has not loaded, while one waits. */
  newHead?: string | undefined;
  /** The signed-in account opened this pull request (#1317). */
  own: boolean;
  /** The host takes reviews here (GitHub). */
  reviews: boolean;
  terms: ForgeTerms;
  /** Bumped by the header's Review control: opens the box on the review side. */
  openReviewRequest: number;
  onCommented: () => void; onReviewSubmitted: () => void; onFailure: Fail;
}): React.ReactElement {
  const key = `${folderId}:${number}`;
  const [, rerender] = useState(0);
  const draft = draftFor(key);
  const update = (patch: Partial<typeof draft>) => { drafts.set(key, {...draftFor(key), ...patch}); rerender(value => value + 1); };
  const verdicts = reviews ? reviewEvents(own) : [];
  const [open, setOpen] = useState(false);
  const [requestedMode, setRequestedMode] = useState<Mode>('comment');
  const [answered, setAnswered] = useState(openReviewRequest);
  if (openReviewRequest !== answered) { setAnswered(openReviewRequest); if (verdicts.length) { setRequestedMode('review'); setOpen(true); } }
  const mode: Mode = verdicts.length === 0 ? 'comment' : requestedMode;
  const [posting, setPosting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const commentRef = useRef<HTMLTextAreaElement | null>(null);
  const reviewRef = useRef<HTMLTextAreaElement | null>(null);
  const reviewStarted = draft.summary.trim().length > 0;
  const verdict: GitHubReviewEvent = verdicts.some(([id]) => id === draft.verdict) ? draft.verdict : 'COMMENT';
  const canSubmitReview = verdict === 'APPROVE' || draft.summary.trim().length > 0;

  const postComment = async () => {
    const text = draftFor(key).comment;
    const body = trimCommentBody(text);
    if (!body || posting) return;
    setPosting(true);
    try {
      await invoke('github.pr.comment', {folderId, number, body});
      // Words typed while posting stay.
      if (draftFor(key).comment === text) update({comment: ''});
      setOpen(false);
      onCommented();
    } catch (cause) {
      onFailure('Could not post the comment', readableFailure(cleanIpcError(cause), 'The host refused the comment. Your draft is still here to try again.'));
    } finally { setPosting(false); }
  };
  const submitReview = async () => {
    const text = draftFor(key).summary;
    if (submitting || !(verdict === 'APPROVE' || text.trim())) return;
    setSubmitting(true);
    try {
      await invoke('github.pr.review', {folderId, number, event: verdict, body: trimCommentBody(text), expectedHeadSha: headSha});
      if (draftFor(key).summary === text) update({summary: ''});
      notifySuccess(VERDICT_SENT[verdict]);
      setOpen(false);
      onReviewSubmitted();
    } catch (cause) {
      onFailure('The review could not be submitted', readableFailure(cleanIpcError(cause), 'The host refused the review. Your draft is still here to try again.'));
      // A refusal usually means new commits: show what the host has now.
      onReviewSubmitted();
    } finally { setSubmitting(false); }
  };

  const title = mode === 'review' ? `Review ${terms.noun}` : `Comment on ${terms.noun}`;
  const placeholder = verdict === 'APPROVE' ? 'Summarize your review (optional)' : verdict === 'REQUEST_CHANGES' ? 'Summarize your review (required to request changes)' : 'Summarize your review';
  return <Popover.Root open={open} onOpenChange={next => { if (next) setRequestedMode(reviewStarted && verdicts.length ? 'review' : 'comment'); setOpen(next); }}>
    <Popover.Trigger className="prc-trigger" aria-label={reviewStarted ? `Review ${terms.noun}` : `Comment on ${terms.noun}`}>
      <MessageSquare size={16} aria-hidden="true"/>
    </Popover.Trigger>
    <Popover.Portal keepMounted><Popover.Positioner side="top" align="end" sideOffset={8} className="ui-menu-positioner">
      <Popover.Popup className="prd-popover prc-popup" aria-label={`${terms.Noun} composer`} initialFocus={mode === 'review' ? reviewRef : commentRef}>
        <div className="prc-head">
          {verdicts.length > 0
            ? <div className="prd-segmented prc-modes" role="tablist" aria-label="Composer mode">
              {(['comment', 'review'] as const).map(value => <button key={value} type="button" role="tab" className="pr-section-tab" aria-selected={mode === value} onClick={() => setRequestedMode(value)}>{value === 'comment' ? 'Comment' : 'Review'}</button>)}
            </div>
            : <h2 className="prd-popover-title prc-title">{title}</h2>}
          <Popover.Close className="prd-icon-button is-small" aria-label="Close composer"><X size={13} aria-hidden="true"/></Popover.Close>
        </div>
        <div hidden={mode !== 'comment'} className="prc-form" data-form="comment">
          <textarea ref={commentRef} className="prc-textarea" rows={3} value={draft.comment} disabled={posting} placeholder="Leave a comment" aria-label={`Comment on this ${terms.noun}`}
            onChange={event => update({comment: event.target.value})}
            onKeyDown={event => { if (submitShortcut(event)) { event.preventDefault(); event.stopPropagation(); if (!event.repeat) void postComment(); } }}/>
          <div className="prc-actions">
            <button type="button" className="prd-button is-outline is-small" disabled={posting || !draft.comment.trim()} onClick={() => void postComment()}>
              <Send size={13} aria-hidden="true"/>{posting ? 'Posting…' : 'Comment'}
            </button>
          </div>
        </div>
        {verdicts.length > 0 && <div hidden={mode !== 'review'} className="prc-form" data-form="review">
          {newHead && <p className="prc-stale" role="status" data-testid="prc-stale"><TriangleAlert size={12} aria-hidden="true"/>
            <span>New commits were pushed. This review applies to <code>{headSha.slice(0, 7)}</code>, the commit on screen.</span></p>}
          <textarea ref={reviewRef} className="prc-textarea" rows={3} value={draft.summary} disabled={submitting} placeholder={placeholder} aria-label="Review summary"
            onChange={event => update({summary: event.target.value})}
            onKeyDown={event => { if (submitShortcut(event)) { event.preventDefault(); event.stopPropagation(); if (!event.repeat) void submitReview(); } }}/>
          {own && <p className="prc-note" role="note">You opened this {terms.noun}, so GitHub only takes a comment from you.</p>}
          <div className="prc-actions">
            {verdicts.length > 1 && <Menu.Root>
              <Menu.Trigger className="prd-button is-outline is-small prc-verdict" aria-label="Review verdict" disabled={submitting}>
                {VERDICT_ICON[verdict]}<span>{verdicts.find(([id]) => id === verdict)?.[1]}</span><ChevronDown size={12} aria-hidden="true" className="prd-dim"/>
              </Menu.Trigger>
              <Menu.Portal><Menu.Positioner side="top" align="end" sideOffset={4} className="ui-menu-positioner">
                <Menu.Popup className="ui-menu prd-menu prc-verdict-menu" aria-label="Review verdict">
                  <Menu.RadioGroup value={verdict} onValueChange={value => update({verdict: value as GitHubReviewEvent})}>
                    {verdicts.map(([id, label]) => <Menu.RadioItem key={id} value={id} data-verdict={id} closeOnClick>
                      {VERDICT_ICON[id]}<span className="pulls-menu-text">{label}</span><Menu.RadioItemIndicator className="prd-menu-check"><Check size={13}/></Menu.RadioItemIndicator>
                    </Menu.RadioItem>)}
                  </Menu.RadioGroup>
                </Menu.Popup>
              </Menu.Positioner></Menu.Portal>
            </Menu.Root>}
            <button type="button" className="prd-button is-primary is-small" data-verdict={verdict} disabled={submitting || !canSubmitReview} onClick={() => void submitReview()}>
              {submitting ? 'Submitting…' : 'Submit review'}
            </button>
          </div>
        </div>}
      </Popover.Popup>
    </Popover.Positioner></Popover.Portal>
  </Popover.Root>;
}

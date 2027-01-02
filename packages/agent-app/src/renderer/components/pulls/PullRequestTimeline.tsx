/**
 * #1331 part 5: the pull request detail view's Timeline tab. One column on a connector line: comments folded into groups,
 * review threads with their replies, verdicts (outdated when given before the newest commit), commits, force-pushes, label,
 * assignee and reviewer changes, state changes and references. Newest first unless the reader flips it.
 * Bodies are the host's text, drawn by the shared markdown renderer with HTML skipped and links checked; nothing here is
 * handed to an agent.
 *
 * Portions derived from T3 Code (apps/web/src/components/pullRequest/PullRequestTimelineTab.tsx at 62a7f1bc),
 * Copyright (c) 2026 T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md; the full license text is in licenses/t3code-MIT.txt.
 */
import React, {useMemo, useState, type ReactNode} from 'react';
import {
  ArrowDownUp, ArrowUpRight, ChevronDown, CircleCheck, CircleX, Eye, EyeOff, FileCode2, GitCommitHorizontal, GitMerge, GitPullRequest, GitPullRequestClosed,
  GitPullRequestDraft, Link2, MessageSquare, Pencil, RotateCcw, Tag, UserMinus, UserPlus, Upload,
} from 'lucide-react';
import type {GitHubConversation, GitHubPullRequest, GitHubReviewThread, PullRequestActivity, PullRequestActor} from '../../../shared/domains/github-protocol';
import type {ForgeTerms} from '../../../shared/forge';
import {invoke} from '../../bridge';
import {openBrowserTab} from '../../store';
import {ResourceState} from '../ResourceState';
import {cleanIpcError} from '../resourceErrors';
import {Tip} from '../Tooltip';
import {Markdown, when, type Query} from './PullRequestSections';
import {PullRequestActorAvatar} from './pullRequestPresentation';
import {
  REVIEW_OUTCOME_LABEL, activitySentence, buildPullRequestTimeline, groupPullRequestTimelineConversations, newestCommitTime, pullRequestReviewOutcome,
  reviewFreshness, type PullRequestReviewOutcome, type TimelineEvent, type TimelineRow, type TimelineThread,
} from './pullRequestTimeline.logic';
import './pull-request-timeline.css';

export type TimelineOrder = 'newest' | 'oldest';
const ORDER_KEY = 'muster.pulls.timelineOrder.v1';
export function readTimelineOrder(): TimelineOrder { try { return localStorage.getItem(ORDER_KEY) === 'oldest' ? 'oldest' : 'newest'; } catch { return 'newest'; } }
export function saveTimelineOrder(order: TimelineOrder): void { try { localStorage.setItem(ORDER_KEY, order); } catch { /* this session only */ } }

/** The tab bar's order switch (upstream puts it at the right end while the Timeline shows). */
export function TimelineOrderToggle({order, onChange}: {order: TimelineOrder; onChange: (order: TimelineOrder) => void}): React.ReactElement {
  return <button type="button" className="prd-button is-ghost is-small prt-order" aria-label={order === 'newest' ? 'Show oldest activity first' : 'Show newest activity first'}
    onClick={() => onChange(order === 'newest' ? 'oldest' : 'newest')}>
    <ArrowDownUp size={12} aria-hidden="true"/>{order === 'newest' ? 'Newest first' : 'Oldest first'}
  </button>;
}

const OUTCOME_ICON: Record<PullRequestReviewOutcome, typeof CircleCheck> = {approved: CircleCheck, 'changes-requested': CircleX, dismissed: EyeOff};

function ActorName({actor}: {actor: PullRequestActor | null}) { return <strong className="prt-actor">{actor?.login ?? 'ghost'}</strong>; }

function Marker({actor, icon, muted = false}: {actor?: PullRequestActor | null; icon: ReactNode; muted?: boolean}) {
  return <span className="prt-marker" data-muted={muted || undefined}>
    {actor ? <PullRequestActorAvatar actor={actor} className="prt-avatar"/> : <span className="prt-marker-icon">{icon}</span>}
  </span>;
}

function OpenOnHost({url}: {url: string | null}) {
  if (!url) return null;
  return <Tip label="Open on the host"><button type="button" className="prd-icon-button is-small prt-open" aria-label="Open activity on host" onClick={() => openBrowserTab(url)}><ArrowUpRight size={12} aria-hidden="true"/></button></Tip>;
}

function Body({text}: {text: string | null}) { return text ? <div className="prt-body"><Markdown text={text}/></div> : null; }

function ConversationCard({event, showPath = true, aside}: {event: TimelineEvent; showPath?: boolean; aside?: ReactNode}) {
  return <article className="prt-card" data-event={event.id}>
    <div className="prt-card-head">
      <div className="prt-card-title">
        <h3 className="prt-line"><ActorName actor={event.actor}/> <span className="prt-muted">{event.kind === 'review' ? 'reviewed' : 'commented'}</span></h3>
        <div className="prt-meta"><span>{when(event.at)}</span>{showPath && event.path ? <span className="prt-path"><FileCode2 size={11} aria-hidden="true"/><span dir="ltr">{event.path}</span></span> : null}</div>
      </div>
      {aside}
      <OpenOnHost url={event.url}/>
    </div>
    <Body text={event.body}/>
  </article>;
}

function ConversationGroup({events}: {events: ReadonlyArray<TimelineEvent>}) {
  const [open, setOpen] = useState(false);
  const authors = [...new Map(events.filter(event => event.actor).map(event => [event.actor!.login.toLowerCase(), event.actor!])).values()];
  const first = events[0];
  if (!first) return null;
  return <div className="prt-item" data-row="comments">
    <Marker actor={authors[0] ?? null} icon={<MessageSquare size={13}/>} muted={!open}/>
    <button type="button" className="prt-group-head" aria-expanded={open} data-open={open || undefined} onClick={() => setOpen(value => !value)}>
      <span className="prt-group-text">
        <span className="prt-group-title">{events.length === 1 ? '1 comment' : `${events.length} comments`}</span>
        <span className="prt-group-sub">{authors.length === 1 ? '1 author' : `${authors.length} authors`} · {when(first.at)}</span>
      </span>
      <ChevronDown size={13} aria-hidden="true" className="prt-chevron"/>
    </button>
    {open && <div className="prt-group-body">{events.map(event => <ConversationCard key={event.id} event={event}/>)}</div>}
  </div>;
}

function ResolveButton({folderId, number, thread, onChanged}: {folderId: string; number: number; thread: GitHubReviewThread; onChanged: () => void}) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const can = thread.isResolved ? thread.viewerCanUnresolve : thread.viewerCanResolve;
  if (!can) return null;
  const run = async () => {
    setBusy(true); setError('');
    try { await invoke('github.pr.resolve', {folderId, number, threadId: thread.id, resolved: !thread.isResolved}); onChanged(); }
    catch (cause) { setError(cleanIpcError(cause)); }
    finally { setBusy(false); }
  };
  return <>
    <button type="button" className="prd-button is-ghost is-small" disabled={busy} onClick={() => void run()}>
      {thread.isResolved ? <RotateCcw size={12} aria-hidden="true"/> : <CircleCheck size={12} aria-hidden="true"/>}{thread.isResolved ? 'Unresolve' : 'Resolve'}
    </button>
    {error && <span className="pr-error prt-inline-error" role="alert">{error}</span>}
  </>;
}

function ReviewThreadEvent({folderId, number, event, thread, onChanged}: {folderId: string; number: number; event: TimelineEvent; thread: TimelineThread; onChanged: () => void}) {
  const [expanded, setExpanded] = useState(!thread.isResolved);
  const replies = thread.replies.length;
  return <div className="prt-item" data-row="thread" data-resolved={thread.isResolved || undefined}>
    <Marker actor={event.actor} icon={<MessageSquare size={13}/>} muted={!expanded}/>
    <button type="button" className="prt-thread-head" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
      {thread.path === null ? <span>Overview</span> : <><FileCode2 size={11} aria-hidden="true"/><span className="prt-mono">{thread.line === null ? thread.path : `${thread.path}:${thread.line}`}</span></>}
      {thread.isResolved && <span className="prt-resolved"><CircleCheck size={11} aria-hidden="true"/>Resolved</span>}
      {thread.isOutdated && <span className="prt-flag">Outdated</span>}
      {!expanded && <span className="prt-flag">· {event.actor?.login ?? 'ghost'}{replies ? ` · ${replies === 1 ? '1 reply' : `${replies} replies`}` : ''}</span>}
      <ChevronDown size={13} aria-hidden="true" className="prt-chevron" data-open={expanded || undefined}/>
    </button>
    {expanded && <>
      <ConversationCard event={event} showPath={false} aside={<ResolveButton folderId={folderId} number={number} thread={thread.source} onChanged={onChanged}/>}/>
      {replies > 0 && <div className="prt-replies">{thread.replies.map(reply => <ConversationCard key={reply.id} event={reply} showPath={false}/>)}</div>}
    </>}
  </div>;
}

function CommitEvent({event}: {event: TimelineEvent}) {
  const commit = event.commit!;
  return <div className="prt-item" data-row="commit">
    <Marker actor={commit.authors[0] ?? null} icon={<GitCommitHorizontal size={13}/>}/>
    <div className="prt-commit">
      <div className="prt-commit-text">
        <div className="prt-commit-title" dir="auto">{commit.headline || 'Untitled commit'}</div>
        <div className="prt-meta"><code className="prt-mono">{commit.oid.slice(0, 7)}</code><span>{when(event.at)}</span></div>
      </div>
      {commit.additions !== null && commit.deletions !== null && <span className="prt-diffstat"><span className="is-add">+{commit.additions}</span> <span className="is-del">−{commit.deletions}</span></span>}
    </div>
  </div>;
}

function LifecycleEvent({event, terms}: {event: TimelineEvent; terms: ForgeTerms}) {
  const {icon, label, tone} = event.kind === 'opened' ? {icon: <GitPullRequest size={13}/>, label: `${terms.Noun} opened`, tone: 'open'}
    : event.kind === 'merged' ? {icon: <GitMerge size={13}/>, label: `${terms.Noun} merged`, tone: 'merged'}
    : event.kind === 'reopened' ? {icon: <GitPullRequest size={13}/>, label: `${terms.Noun} reopened`, tone: 'open'}
    : {icon: <GitPullRequestClosed size={13}/>, label: `${terms.Noun} closed`, tone: 'closed'};
  return <div className="prt-item" data-row={event.kind}>
    <span className="prt-marker"><span className="prt-marker-icon" data-tone={tone}>{icon}</span></span>
    <div className="prt-plain">
      <div className="prt-line">{event.actor ? <><ActorName actor={event.actor}/> </> : null}<strong>{label}</strong></div>
      <div className="prt-meta"><span>{when(event.at)}</span></div>
    </div>
  </div>;
}

function VerdictEvent({event, outcome, freshness}: {event: TimelineEvent; outcome: PullRequestReviewOutcome; freshness: 'current' | 'outdated'}) {
  const Icon = OUTCOME_ICON[outcome];
  const words = REVIEW_OUTCOME_LABEL[outcome];
  const stale = freshness === 'outdated';
  return <div className="prt-item" data-row="verdict" data-outcome={outcome} data-stale={stale || undefined}>
    <Marker actor={event.actor} icon={<Icon size={13}/>}/>
    <div className="prt-plain">
      <div className="prt-card-head">
        <div className="prt-card-title">
          <h3 className="prt-line"><ActorName actor={event.actor}/> {stale
            ? <Tip label={words.staleLabel}><span className="prt-verdict is-stale" tabIndex={0}><span aria-hidden="true">{words.label}</span><span className="visually-hidden">{words.stale}</span></span></Tip>
            : <span className="prt-verdict" data-outcome={outcome}>{words.label}</span>}</h3>
          <div className="prt-meta"><span>{when(event.at)}</span></div>
        </div>
        <OpenOnHost url={event.url}/>
      </div>
      <Body text={event.body}/>
    </div>
  </div>;
}

const ACTIVITY_ICON: Partial<Record<string, typeof Tag>> = {
  labeled: Tag, unlabeled: Tag, assigned: UserPlus, unassigned: UserMinus, 'review-requested': Eye, 'review-request-removed': EyeOff,
  renamed: Pencil, referenced: Link2, 'force-pushed': Upload, 'ready-for-review': GitPullRequest, 'converted-to-draft': GitPullRequestDraft,
};
function ActivityEvent({event}: {event: TimelineEvent}) {
  const activity = event.activity!;
  const Icon = ACTIVITY_ICON[activity.kind] ?? GitCommitHorizontal;
  const reference = activity.reference;
  return <div className="prt-item is-compact" data-row="activity" data-kind={activity.kind}>
    <span className="prt-marker"><span className="prt-marker-icon is-small"><Icon size={12}/></span></span>
    <div className="prt-activity">
      <ActorName actor={event.actor}/> <span className="prt-muted" dir="auto">{activitySentence(activity)}</span>
      {reference && <button type="button" className="prd-link prt-ref" aria-label={`Open ${reference.repository}#${reference.number}`} onClick={() => openBrowserTab(reference.url)}><ArrowUpRight size={11} aria-hidden="true"/></button>}
      <span className="prt-meta is-inline">{when(event.at)}</span>
    </div>
  </div>;
}

export function PullRequestTimeline({folderId, pr, conversation, threads, activity, order, terms, onThreadsChanged}: {
  folderId: string; pr: GitHubPullRequest;
  conversation: Query<GitHubConversation>; threads: Query<{items: GitHubReviewThread[]}>; activity: Query<PullRequestActivity>;
  order: TimelineOrder; terms: ForgeTerms; onThreadsChanged: () => void;
}): React.ReactElement {
  const events = useMemo(() => buildPullRequestTimeline({pr, conversation: conversation.value, threads: threads.value?.items, activity: activity.value?.events}),
    [pr.author, pr.createdAt, pr.avatarUrl, conversation.value, threads.value, activity.value]);
  const rows = useMemo(() => groupPullRequestTimelineConversations(order === 'newest' ? events : [...events].reverse()), [events, order]);
  const newest = newestCommitTime(events);
  const loading = !conversation.value && !conversation.error || !activity.value && !activity.error;
  const failures = ([['comments', conversation], ['review threads', threads], ['activity', activity]] as const).filter(([, query]) => query.error);
  const renderRow = (row: TimelineRow) => {
    if (row.kind === 'comments') return <ConversationGroup key={`g:${(order === 'newest' ? row.events.at(-1) : row.events[0])?.id}`} events={row.events}/>;
    const event = row.event;
    if (event.thread) return <ReviewThreadEvent key={`t:${event.id}:${event.thread.isResolved}`} folderId={folderId} number={pr.number} event={event} thread={event.thread} onChanged={onThreadsChanged}/>;
    if (event.kind === 'commit') return <CommitEvent key={event.id} event={event}/>;
    if (event.kind === 'activity') return <ActivityEvent key={event.id} event={event}/>;
    const outcome = event.kind === 'review' ? pullRequestReviewOutcome(event.reviewState) : null;
    if (outcome) return <VerdictEvent key={event.id} event={event} outcome={outcome} freshness={reviewFreshness(event, newest)}/>;
    return <LifecycleEvent key={event.id} event={event} terms={terms}/>;
  };
  return <div className="prt" data-order={order}>
    {failures.map(([what, query]) => <ResourceState key={what} kind="error" compact message={`The ${what} could not be loaded. ${query.error}`} onRetry={() => void query.reload()}/>)}
    {activity.value?.truncated && <p className="prt-note" role="note">Older activity is not shown here. Open the {terms.noun} on {terms.label} for all of it.</p>}
    {loading ? <ResourceState kind="loading" label="Loading activity" rows={4} compact/>
      : events.length === 0 ? <div className="prt-empty"><GitPullRequest size={18} aria-hidden="true"/><p>No activity yet.</p></div>
      : <div className="prt-list">{rows.map(renderRow)}</div>}
  </div>;
}

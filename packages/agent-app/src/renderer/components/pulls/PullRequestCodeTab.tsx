/**
 * Portions derived from T3 Code (apps/web/src/components/pullRequest/PullRequestCodeTab.tsx, PullRequestReviewForm.tsx,
 * PullRequestComposer.tsx and PullRequestReviewAnnotation.tsx at 62a7f1bc), Copyright (c) 2026 T3 Tools Inc., MIT License.
 * See THIRD_PARTY_NOTICES.md; the full license text is in licenses/t3code-MIT.txt.
 *
 * #1331 part 6: the pull request detail view's Code tab.
 * - Scope picker: all changes, or the files one commit changed.
 * - A Viewed box per file, kept in the runtime per pull request. A file a newer commit changed reads "Changed" until it is
 *   marked again; Shift-click marks a run of files; a viewed file folds.
 * - Line comments go into one pending review (kept in the runtime, so they survive switching tabs and a reload): a line,
 *   or a range with Shift-click on a second line's "+". The bar counts them and submits them all in one review with
 *   Comment, Approve or Request changes, or discards them.
 * - #1317: on your own pull request only Comment is offered, and the review is sent on the head on screen. While newer
 *   commits wait, or the comments were written on an older head, Submit is blocked and says why.
 * The diff itself is Muster's DiffEditorView (syntax colour and the complete inline diff); GitHub's text is rendered only
 * through the markdown renderer.
 */
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Menu} from '@base-ui/react/menu';
import {Popover} from '@base-ui/react/popover';
import {ChevronDown, ChevronRight, Info, MessageSquare, MessageSquareOff, Trash2, TriangleAlert} from 'lucide-react';
import type {
  GitHubFilesViewed, GitHubPendingReview, GitHubPullCommits, GitHubPullFile, GitHubPullFiles, GitHubPullRequest, GitHubReviewEvent, GitHubReviewThread,
} from '../../../shared/domains/github-protocol';
import type {ForgeTerms} from '../../../shared/forge';
import type {EditorLine} from '../../diffEditorModel';
import {invoke} from '../../bridge';
import {notifySuccess, openBrowserTab} from '../../store';
import {reviewEvents} from '../../pullRequestReview';
import {DiffEditorView, patchEditorModel, type DiffLineExtras} from '../FileDiffEditor';
import {GitCounts, GitStatusBadge} from '../GitStatus';
import {ResourceState} from '../ResourceState';
import {cleanIpcError} from '../resourceErrors';
import {Tip} from '../Tooltip';
import {Markdown, ReviewThread, useQuery} from './PullRequestSections';
import {readableFailure} from './pullRequestDetail.logic';
import {
  REVIEW_SENT_LABELS, canSubmitReview, countViewedFiles, isFileChangedSinceViewed, isFileViewed, lineDraftLabel, pendingCommentsAt, pendingReviewBlock,
  reviewSummaryPlaceholder, startOrExtendDraft, toFileViewedStates, viewedRange, type FileViewedOverlay, type LineDraft, type PendingReviewBlock,
} from './pullRequestCodeTab.logic';
import './pull-request-code-tab.css';

export interface PullRequestCodeTabProps {
  folderId: string;
  /** The pull request as shown: its head is the reviewed head while newer commits wait (#1317). */
  pr: GitHubPullRequest;
  terms: ForgeTerms;
  /** GitHub: the scope picker, Viewed boxes and the pending review. Other hosts show the whole change only. */
  github: boolean;
  threadsSupported: boolean;
  /** The viewer opened this pull request: GitHub takes only a comment from them. */
  own: boolean;
  /** A newer head waiting to be loaded. */
  newHead?: string;
  onLoadNewCommits: () => void;
  /** A review went in (or was refused because the head moved): re-read the pull request. */
  onReviewed: () => void;
  onFailure: (title: string, detail: string) => void;
}

const EMPTY_REVIEW: GitHubPendingReview = {headSha: null, comments: []};
const rowSide = (row: EditorLine) => row.kind === 'deleted' ? 'LEFT' as const : 'RIGHT' as const;
const threadKey = (path: string, side: string, line: number | null) => `${path}\0${side}\0${line ?? ''}`;

export function PullRequestCodeTab(props: PullRequestCodeTabProps): React.ReactElement {
  const {folderId, pr, terms, github, own, newHead, onFailure} = props;
  const number = pr.number, head = pr.headSha;
  const [commit, setCommit] = useState<string | null>(null);
  const commits = useQuery<GitHubPullCommits | null>(`commits:${folderId}:${number}:${head}:${github}`,
    refresh => github ? invoke('github.pr.commits', {folderId, number, headSha: head, refresh}) : Promise.resolve(null));
  // A commit that is not among the head's commits (the head moved) reads as the whole change again.
  const selected = commit ? commits.value?.items.find(item => item.sha === commit) : undefined;
  const scope = selected ? selected.sha : null;
  const files = useQuery<GitHubPullFiles>(`code-files:${folderId}:${number}:${head}:${scope ?? 'all'}`,
    refresh => scope ? invoke('github.pr.commitFiles', {folderId, number, sha: scope, refresh}) : invoke('github.pr.files', {folderId, number, refresh, headSha: head}));
  const lineComments = props.threadsSupported && github && pr.state === 'open' && scope === null;
  const threads = useQuery<{items: GitHubReviewThread[]}>(`threads:${folderId}:${number}:${props.threadsSupported}`,
    refresh => props.threadsSupported ? invoke('github.pr.threads', {folderId, number, refresh}) : Promise.resolve({items: []}));

  // Viewed marks: what the runtime read, plus presses it has not confirmed yet.
  const viewedOn = github && scope === null;
  const viewed = useQuery<GitHubFilesViewed | null>(`viewed:${folderId}:${number}:${head}:${github}`,
    () => github ? invoke('github.pr.viewed', {folderId, number, headSha: head}) : Promise.resolve(null));
  const [confirmed, setConfirmed] = useState<GitHubFilesViewed | null>(null);
  useEffect(() => { if (viewed.value !== undefined) setConfirmed(viewed.value); }, [viewed.value]);
  const states = useMemo(() => toFileViewedStates(confirmed?.headSha === head ? confirmed.files : undefined), [confirmed, head]);
  const [overlay, setOverlay] = useState<FileViewedOverlay>(() => new Map());
  const anchor = useRef<string | null>(null);

  // The pending review lives in the runtime; this is its last answer.
  const pendingRead = useQuery<GitHubPendingReview>(`pending:${folderId}:${number}:${github}`,
    () => github ? invoke('github.pr.pendingReview', {folderId, number}) : Promise.resolve(EMPTY_REVIEW));
  const [review, setReview] = useState<GitHubPendingReview>(EMPTY_REVIEW);
  useEffect(() => { if (pendingRead.value) setReview(pendingRead.value); }, [pendingRead.value]);

  const [draft, setDraft] = useState<LineDraft>();
  const [bulk, setBulk] = useState<{open: boolean; n: number}>();
  const [folded, setFolded] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  useEffect(() => { setDraft(undefined); anchor.current = null; }, [scope, head]);

  const byLine = useMemo(() => {
    const map = new Map<string, GitHubReviewThread[]>();
    for (const thread of threads.value?.items ?? []) { const key = threadKey(thread.path, thread.side, thread.line); map.set(key, [...(map.get(key) ?? []), thread]); }
    return map;
  }, [threads.value]);

  const items = files.value?.items ?? [];
  const paths = useMemo(() => items.map(file => file.path), [items]);
  const viewedCount = countViewedFiles(paths, states, overlay);

  const pressViewed = useCallback(async (path: string, value: boolean, shift: boolean) => {
    const targets = shift ? viewedRange(paths, anchor.current, path) : [path];
    anchor.current = path;
    if (!targets.length) return;
    setOverlay(previous => { const next = new Map(previous); for (const target of targets) next.set(target, value); return next; });
    setFolded(previous => { const next = new Map(previous); for (const target of targets) next.set(target, value); return next; });
    const settle = () => setOverlay(previous => { const next = new Map(previous); for (const target of targets) if (next.get(target) === value) next.delete(target); return next; });
    try {
      const answer = await invoke('github.pr.setViewed', {folderId, number, headSha: head, files: targets.map(target => ({path: target, viewed: value}))});
      setConfirmed(answer); settle();
    } catch (cause) {
      settle();
      setFolded(previous => { const next = new Map(previous); for (const target of targets) next.set(target, !value); return next; });
      onFailure('Could not save the Viewed mark', readableFailure(cleanIpcError(cause), 'Try again in a moment.'));
    }
  }, [paths, folderId, number, head, onFailure]);

  const addToReview = async (target: LineDraft, body: string) => {
    const next = await invoke('github.pr.pendingReview.add', {folderId, number, headSha: head, path: target.path, line: target.line, side: target.side,
      ...(target.startLine !== undefined ? {startLine: target.startLine, startSide: target.side} : {}), body});
    setReview(next); setDraft(undefined);
  };
  const commentNow = async (target: LineDraft, body: string) => {
    await invoke('github.pr.reviewComment', {folderId, number, path: target.path, line: target.line, side: target.side, body});
    setDraft(undefined); void threads.reload();
  };
  const removePending = async (id: string) => {
    try { setReview(await invoke('github.pr.pendingReview.remove', {folderId, number, id})); }
    catch (cause) { onFailure('Could not discard the comment', readableFailure(cleanIpcError(cause), 'Try again in a moment.')); }
  };

  const block = pendingReviewBlock({shownHead: head, newHead, pendingHead: review.comments.length ? review.headSha : null});
  const noun = terms.noun;
  const toolbar = <div className="prc-toolbar">
    {github && <ScopePicker commits={commits.value ?? undefined} error={commits.error} scope={scope} onScope={setCommit}/>}
    <span className="prc-meta">
      <span className="prc-count">{items.length}{files.value?.truncated ? '+' : ''} {items.length === 1 ? 'file' : 'files'}</span>
      {viewedOn && items.length > 0 && <span className="prc-viewed-count" data-testid="prc-viewed-count">
        <span aria-hidden="true">·</span>{viewedCount} / {items.length} viewed
        <Tip label="These ticks are kept in Muster, not on GitHub. They follow this pull request in every Muster window, but GitHub won’t show them.">
          <span className="prc-hint" aria-label="These ticks are kept in Muster, not on GitHub"><Info size={13} aria-hidden="true"/></span>
        </Tip>
        {viewed.error && <Tip label={`The boxes below are whatever was last read. ${viewed.error}`}>
          <span className="prc-hint is-warn" aria-label="Your ticks could not be read"><TriangleAlert size={13} aria-hidden="true"/></span>
        </Tip>}
      </span>}
      {scope !== null && props.threadsSupported && <Tip label="A comment is anchored to the whole change, so switch to All changes to write one.">
        <span className="prc-hint" aria-label="Line comments are written from the whole change"><MessageSquareOff size={13} aria-hidden="true"/></span>
      </Tip>}
    </span>
    {items.length > 1 && <span className="prc-tools">
      <button type="button" className="prd-link" onClick={() => setBulk(value => ({open: false, n: (value?.n ?? 0) + 1}))}>Collapse all</button>
      <button type="button" className="prd-link" onClick={() => setBulk(value => ({open: true, n: (value?.n ?? 0) + 1}))}>Expand all</button>
    </span>}
  </div>;

  return <div className="prc" data-scope={scope ?? 'all'}>
    <div className="prc-sticky">
      {toolbar}
      {review.comments.length > 0 && <PendingReviewBar folderId={folderId} pr={pr} own={own} review={review} block={block} noun={noun}
        onLoadNewCommits={props.onLoadNewCommits} onChanged={setReview} onReviewed={props.onReviewed} onFailure={onFailure}/>}
    </div>
    {!files.value ? files.error
      ? <ResourceState kind="error" message="Couldn’t load the changes" detail={files.error} onRetry={() => void files.reload()}>
        <button type="button" onClick={() => openBrowserTab(pr.url)}>Open on {terms.label}</button>
      </ResourceState>
      : <ResourceState kind="loading" label="Loading changed files" rows={4} compact/>
      : <div className="pr-files prc-files">
        {threads.error && scope === null && <p className="pr-error" role="alert">Review comments couldn’t load: {threads.error}</p>}
        {!props.threadsSupported && <p className="pr-muted" role="note">Line comments are GitHub-only in Muster for now; open this {noun} on {terms.label} to comment on a line.</p>}
        {scope === null && files.value.headSha && files.value.headSha !== head && <p className="pr-muted" role="note">These changes include the commits pushed after you loaded this {noun}.</p>}
        {files.value.truncated && <p className="pr-muted" role="note">Showing the first {items.length} files. Open the {noun} in the browser for the rest.</p>}
        {!items.length && <ResourceState kind="empty" message={scope ? 'This commit has no file changes.' : 'No files changed.'} compact/>}
        {items.map(file => <CodeTabFile key={`${scope ?? 'all'}:${file.path}`} folderId={folderId} pr={pr} file={file} bulk={bulk}
          folded={folded.get(file.path)} viewedReady={confirmed !== null} viewedOn={viewedOn} viewed={isFileViewed(file.path, states, overlay)} changed={isFileChangedSinceViewed(file.path, states, overlay)}
          onViewed={(value, shift) => void pressViewed(file.path, value, shift)}
          threads={scope === null ? byLine : undefined} outdated={scope === null ? (threads.value?.items ?? []).filter(thread => thread.path === file.path && (thread.line == null || thread.isOutdated)) : []}
          onThreadsChanged={() => void threads.reload()} lineComments={lineComments} review={review} draft={draft?.path === file.path ? draft : undefined}
          onDraft={(row, extend) => setDraft(current => startOrExtendDraft(current, {path: file.path, side: rowSide(row), line: row.line!}, extend))}
          onCancelDraft={() => setDraft(undefined)} onAddToReview={addToReview} onCommentNow={commentNow} onRemovePending={id => void removePending(id)}/>)}
      </div>}
  </div>;
}

/** All changes, or one commit's files. */
function ScopePicker({commits, error, scope, onScope}: {commits?: GitHubPullCommits; error?: string; scope: string | null; onScope: (sha: string | null) => void}): React.ReactElement {
  const chosen = scope ? commits?.items.find(item => item.sha === scope) : undefined;
  const label = chosen ? chosen.subject : 'All changes';
  if (error && !commits) return <Tip label={`The commits couldn’t be read. ${error}`}><span className="prc-scope is-static">All changes</span></Tip>;
  return <Menu.Root>
    <Menu.Trigger className="prc-scope" aria-label={`Diff scope: ${label}`} disabled={!commits}>
      <span className="prc-scope-text">{label}</span>
      {chosen && <code className="prc-sha">{chosen.sha.slice(0, 7)}</code>}
      <ChevronDown size={13} aria-hidden="true"/>
    </Menu.Trigger>
    <Menu.Portal><Menu.Positioner side="bottom" align="start" sideOffset={4} className="ui-menu-positioner">
      <Menu.Popup className="ui-menu prd-menu prc-scope-menu" aria-label="Diff scope">
        <Menu.RadioGroup value={scope ?? 'all'} onValueChange={value => onScope(value === 'all' ? null : String(value))} aria-label="Diff scope">
          <Menu.RadioItem value="all" closeOnClick className="prd-menu-radio">
            <span className="prd-menu-two"><span>All changes</span>{commits && <span className="prd-menu-hint">{commits.items.length} {commits.items.length === 1 ? 'commit' : 'commits'}</span>}</span>
            <Menu.RadioItemIndicator className="prd-menu-check" keepMounted={false}>✓</Menu.RadioItemIndicator>
          </Menu.RadioItem>
          {commits && commits.items.length > 0 && <Menu.Separator/>}
          {(commits?.items ?? []).slice().reverse().map(item => <Menu.RadioItem key={item.sha} value={item.sha} closeOnClick className="prd-menu-radio">
            <span className="prd-menu-two"><span className="prc-commit-subject" dir="auto" title={item.subject}>{item.subject}</span><span className="prd-menu-hint">{item.author}</span></span>
            <code className="prc-sha">{item.sha.slice(0, 7)}</code>
            <Menu.RadioItemIndicator className="prd-menu-check" keepMounted={false}>✓</Menu.RadioItemIndicator>
          </Menu.RadioItem>)}
        </Menu.RadioGroup>
        {commits?.truncated && <p className="prc-menu-note">GitHub lists the first 250 commits.</p>}
      </Menu.Popup>
    </Menu.Positioner></Menu.Portal>
  </Menu.Root>;
}

function CodeTabFile({folderId, pr, file, bulk, folded, viewedReady, viewedOn, viewed, changed, onViewed, threads, outdated, onThreadsChanged, lineComments, review, draft, onDraft, onCancelDraft, onAddToReview, onCommentNow, onRemovePending}: {
  folderId: string; pr: GitHubPullRequest; file: GitHubPullFile; bulk?: {open: boolean; n: number}; folded?: boolean; viewedReady: boolean;
  viewedOn: boolean; viewed: boolean; changed: boolean; onViewed: (value: boolean, shift: boolean) => void;
  threads?: Map<string, GitHubReviewThread[]>; outdated: GitHubReviewThread[]; onThreadsChanged: () => void;
  lineComments: boolean; review: GitHubPendingReview; draft?: LineDraft;
  onDraft: (row: EditorLine, extend: boolean) => void; onCancelDraft: () => void;
  onAddToReview: (draft: LineDraft, body: string) => Promise<void>; onCommentNow: (draft: LineDraft, body: string) => Promise<void>; onRemovePending: (id: string) => void;
}): React.ReactElement {
  // A viewed file starts folded; marking one folds it, unmarking opens it.
  const [open, setOpen] = useState(!viewed);
  useEffect(() => { if (bulk) setOpen(bulk.open); }, [bulk?.n]);
  useEffect(() => { if (folded !== undefined) setOpen(!folded); }, [folded]);
  useEffect(() => { if (viewedReady && viewed && folded === undefined) setOpen(false); }, [viewedReady]);
  const model = useMemo(() => file.patch ? patchEditorModel(file.patch, file.path) : undefined, [file.patch, file.path]);
  const extras: DiffLineExtras = {
    addLabel: 'Comment on line',
    ...(lineComments ? {onAdd: (row: EditorLine, how: {shiftKey: boolean}) => { if (row.line != null) onDraft(row, how.shiftKey); }} : {}),
    render: row => {
      if (row.line == null) return null;
      const side = rowSide(row);
      const list = threads ? (threads.get(threadKey(file.path, side, row.line)) ?? []).filter(thread => !thread.isOutdated) : [];
      const pending = lineComments ? pendingCommentsAt(review.comments, file.path, side, row.line) : [];
      const drafting = draft && draft.line === row.line && draft.side === side;
      if (!list.length && !pending.length && !drafting) return null;
      return <div className="pr-line-threads">
        {list.map(thread => <ReviewThread key={thread.id} folderId={folderId} number={pr.number} thread={thread} onChanged={onThreadsChanged}/>)}
        {pending.map(comment => <div key={comment.id} className="pr-thread prc-pending" data-testid="prc-pending-comment">
          <div className="prc-pending-head">
            <MessageSquare size={12} aria-hidden="true"/>
            <span>{comment.startLine !== undefined ? `${lineDraftLabel(comment)[0]!.toUpperCase()}${lineDraftLabel(comment).slice(1)} · ` : ''}Pending. Sent when you submit the review</span>
            <Tip label="Discard this comment"><button type="button" className="prd-icon-button is-small" aria-label="Discard this comment" onClick={() => onRemovePending(comment.id)}><Trash2 size={12} aria-hidden="true"/></button></Tip>
          </div>
          <Markdown text={comment.body}/>
        </div>)}
        {drafting && <LineCommentDraft key={`${draft.side}:${draft.line}`} draft={draft} onCancel={onCancelDraft} onAddToReview={onAddToReview} onCommentNow={onCommentNow}/>}
      </div>;
    },
  };
  const label = changed ? 'Changed' : 'Viewed';
  return <section className="pr-file prc-file" aria-label={file.path} data-viewed={viewed || undefined}>
    <div className="pr-file-head prc-file-head">
      <button type="button" className="prc-file-toggle" aria-expanded={open} onClick={() => setOpen(value => !value)}>
        {open ? <ChevronDown size={13} aria-hidden="true"/> : <ChevronRight size={13} aria-hidden="true"/>}
        <span className="pr-file-path" title={file.previousPath ? `${file.previousPath} → ${file.path}` : file.path}>{file.previousPath ? `${file.previousPath} → ` : ''}{file.path}</span>
      </button>
      <GitCounts adds={file.additions} dels={file.deletions}/>
      <GitStatusBadge status={file.status}/>
      {viewedOn && <label className="prc-viewed" data-changed={changed || undefined}>
        <input type="checkbox" checked={viewed} aria-label={`${label}: ${file.path}`}
          onClick={event => { event.preventDefault(); onViewed(!viewed, event.shiftKey); }} onChange={() => undefined}/>
        {changed ? <Tip label="This file has been pushed to since you marked it viewed."><span className="prc-changed">Changed</span></Tip> : <span>Viewed</span>}
      </label>}
    </div>
    {open && <>
      {outdated.length > 0 && <div className="pr-line-threads is-outdated"><p className="pr-muted">Outdated comments</p>{outdated.map(thread => <ReviewThread key={thread.id} folderId={folderId} number={pr.number} thread={thread} onChanged={onThreadsChanged}/>)}</div>}
      {model ? <DiffEditorView model={model} path={file.path} folderId={folderId} maxHeight={null} fold lineExtras={extras} label={`Changes in ${file.path}`}/>
        : <p className="pr-muted pr-file-empty">{file.status === 'renamed' ? 'Renamed without changes.' : 'Binary or large file: no inline diff.'}</p>}
    </>}
  </section>;
}

/** The comment being written on a line or a range: Add to review (pending), or Comment now for one line. */
function LineCommentDraft({draft, onCancel, onAddToReview, onCommentNow}: {
  draft: LineDraft; onCancel: () => void; onAddToReview: (draft: LineDraft, body: string) => Promise<void>; onCommentNow: (draft: LineDraft, body: string) => Promise<void>;
}): React.ReactElement {
  const [body, setBody] = useState(''), [busy, setBusy] = useState<'review' | 'now' | null>(null), [error, setError] = useState('');
  const label = lineDraftLabel(draft);
  const run = async (how: 'review' | 'now') => {
    if (!body.trim() || busy) return;
    setBusy(how); setError('');
    try { await (how === 'review' ? onAddToReview : onCommentNow)(draft, body); }
    catch (cause) { setError(cleanIpcError(cause)); setBusy(null); }
  };
  const ranged = draft.startLine !== undefined;
  return <form className="pr-reply pr-thread prc-draft" aria-label={`Comment on ${label}`} onSubmit={event => { event.preventDefault(); void run('review'); }}>
    <p className="prc-draft-label">Comment on {label}{!ranged && <span className="prd-dim"> · Shift-click another line’s + for a range</span>}</p>
    <textarea value={body} rows={3} autoFocus placeholder="Leave a comment" aria-label="Line comment" disabled={busy !== null} onChange={event => setBody(event.target.value)}
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); onCancel(); } if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void run('review'); } }}/>
    {error && <p className="pr-error" role="alert">{error}</p>}
    <div className="pr-form-actions">
      <button type="button" className="prd-button is-ghost is-small" onClick={onCancel}>Cancel</button>
      {!ranged && <button type="button" className="prd-button is-outline is-small" disabled={busy !== null || !body.trim()} onClick={() => void run('now')}>{busy === 'now' ? 'Commenting…' : 'Comment now'}</button>}
      <button type="button" className="prd-button is-primary is-small" disabled={busy !== null || !body.trim()} onClick={() => void run('review')}>{busy === 'review' ? 'Adding…' : 'Add to review'}</button>
    </div>
  </form>;
}

/** The pending review: how many comments wait, Discard, and Submit review with its outcome. */
function PendingReviewBar({folderId, pr, own, review, block, noun, onLoadNewCommits, onChanged, onReviewed, onFailure}: {
  folderId: string; pr: GitHubPullRequest; own: boolean; review: GitHubPendingReview; block: PendingReviewBlock | null; noun: string;
  onLoadNewCommits: () => void; onChanged: (review: GitHubPendingReview) => void; onReviewed: () => void; onFailure: (title: string, detail: string) => void;
}): React.ReactElement {
  const count = review.comments.length;
  const [busy, setBusy] = useState<'discard' | 'repin' | null>(null);
  const act = async (what: 'discard' | 'repin') => {
    setBusy(what);
    try { onChanged(await (what === 'discard' ? invoke('github.pr.pendingReview.discard', {folderId, number: pr.number}) : invoke('github.pr.pendingReview.repin', {folderId, number: pr.number, headSha: pr.headSha}))); }
    catch (cause) { onFailure(what === 'discard' ? 'Could not discard the pending comments' : 'Could not move the pending comments', readableFailure(cleanIpcError(cause), 'Try again in a moment.')); }
    finally { setBusy(null); }
  };
  return <div className="prc-pending-bar" role="region" aria-label="Pending review" data-testid="prc-pending-bar" data-blocked={block?.kind}>
    <div className="prc-pending-row">
      <MessageSquare size={14} aria-hidden="true"/>
      <span className="prc-pending-count">{count} pending {count === 1 ? 'comment' : 'comments'}</span>
      <span className="prd-dim">Sent together when you submit the review</span>
      <span className="prc-pending-actions">
        <Tip label="Discard pending line comments"><button type="button" className="prd-icon-button is-small" aria-label="Discard pending line comments" disabled={busy !== null} onClick={() => void act('discard')}><Trash2 size={13} aria-hidden="true"/></button></Tip>
        <SubmitReview folderId={folderId} pr={pr} own={own} count={count} block={block} noun={noun} onSubmitted={() => { onChanged(EMPTY_REVIEW); onReviewed(); }}
          onRefused={onReviewed} onFailure={onFailure}/>
      </span>
    </div>
    {block?.kind === 'new-commits' && <div className="prd-alert prc-stale" role="status" data-testid="prc-stale">
      <TriangleAlert size={14} aria-hidden="true"/>
      <span>Your review waits: new commits were pushed after <code>{block.reviewedHead.slice(0, 7)}</code>. Load them and check your comments before you submit.</span>
      <button type="button" className="prd-button is-outline is-small" onClick={onLoadNewCommits}>Load new commits</button>
    </div>}
    {block?.kind === 'moved' && <div className="prd-alert prc-stale" role="status" data-testid="prc-stale">
      <TriangleAlert size={14} aria-hidden="true"/>
      <span>These comments were written on <code>{block.writtenOn.slice(0, 7)}</code>, before the latest commits. Their lines may have moved.</span>
      <button type="button" className="prd-button is-outline is-small" disabled={busy !== null} onClick={() => void act('repin')}>{busy === 'repin' ? 'Moving…' : `Move to ${block.shownHead.slice(0, 7)}`}</button>
    </div>}
  </div>;
}

function SubmitReview({folderId, pr, own, count, block, noun, onSubmitted, onRefused, onFailure}: {
  folderId: string; pr: GitHubPullRequest; own: boolean; count: number; block: PendingReviewBlock | null; noun: string;
  onSubmitted: () => void; onRefused: () => void; onFailure: (title: string, detail: string) => void;
}): React.ReactElement {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<GitHubReviewEvent>('COMMENT');
  const [summary, setSummary] = useState('');
  const [pending, setPending] = useState(false);
  const offered = reviewEvents(own);
  const event: GitHubReviewEvent = offered.some(([id]) => id === chosen) ? chosen : 'COMMENT';
  const submit = async () => {
    if (pending || block || !canSubmitReview(event, summary, count)) return;
    setPending(true);
    try {
      await invoke('github.pr.pendingReview.submit', {folderId, number: pr.number, event, body: summary, expectedHeadSha: pr.headSha});
      notifySuccess(REVIEW_SENT_LABELS[event]);
      setSummary(''); setOpen(false); onSubmitted();
    } catch (cause) {
      // Nothing typed is lost: the comments stay pending and the summary stays here.
      onFailure('The review could not be submitted', readableFailure(cleanIpcError(cause), 'The host refused the review. Your draft is still here to try again.'));
      onRefused();
    } finally { setPending(false); }
  };
  if (block) return <Tip label={block.reason}><button type="button" className="prd-button is-primary is-small" aria-disabled="true" aria-description={block.reason} data-testid="prc-submit">Submit review</button></Tip>;
  return <Popover.Root open={open} onOpenChange={setOpen}>
    <Popover.Trigger className="prd-button is-primary is-small" data-testid="prc-submit">Submit review<ChevronDown size={12} aria-hidden="true"/></Popover.Trigger>
    <Popover.Portal><Popover.Positioner side="bottom" align="end" sideOffset={6} className="ui-menu-positioner">
      <Popover.Popup className="prd-popover prc-submit-popover" aria-label="Submit review">
        <p className="prd-popover-title">Submit review</p>
        <p className="prd-popover-muted">{count} line {count === 1 ? 'comment' : 'comments'} on <code>{pr.headSha.slice(0, 7)}</code> go in this review.</p>
        <textarea className="prc-summary" value={summary} rows={3} aria-label="Review summary" placeholder={reviewSummaryPlaceholder(event, count)} disabled={pending}
          onChange={change => setSummary(change.target.value)} onKeyDown={key => { if (key.key === 'Enter' && (key.metaKey || key.ctrlKey)) { key.preventDefault(); void submit(); } }}/>
        <fieldset className="prc-verdicts" disabled={pending}><legend className="pr-sr">Review outcome</legend>
          {offered.map(([id, label]) => <label key={id} className="prc-verdict"><input type="radio" name={`prc-verdict-${pr.number}`} checked={event === id} onChange={() => setChosen(id)}/>
            <span className="prd-menu-two"><span>{label}</span><span className="prd-menu-hint">{id === 'COMMENT' ? 'General feedback without approving' : id === 'APPROVE' ? 'Give your approval to merge' : 'Feedback that must be addressed before merging'}</span></span>
          </label>)}
        </fieldset>
        {own && <p className="prd-popover-muted" role="note">You opened this {noun}, so GitHub only takes a comment from you.</p>}
        <div className="prd-popover-actions prc-submit-actions">
          <button type="button" className="prd-button is-ghost is-small" disabled={pending} onClick={() => setOpen(false)}>Cancel</button>
          <button type="button" className="prd-button is-primary is-small" disabled={pending || !canSubmitReview(event, summary, count)} onClick={() => void submit()}>{pending ? 'Submitting…' : 'Submit review'}</button>
        </div>
      </Popover.Popup>
    </Popover.Positioner></Popover.Portal>
  </Popover.Root>;
}

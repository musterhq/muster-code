/**
 * The pull request detail panel's sections (GIT-12), shared by the Summary, Timeline and Code tabs (#1331): the
 * conversation, the checks with CI repair, and the changed files with inline review threads. Later parts replace them.
 */
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {ArrowUpRight, ChevronDown, ChevronRight, MessageSquare} from 'lucide-react';
import type {
  GitHubCheck, GitHubChecks, GitHubConversation, GitHubPullFile, GitHubPullFiles, GitHubPullRequest, GitHubReviewThread,
} from '../../../shared/domains/github-protocol';
import type {EditorLine} from '../../diffEditorModel';
import {invoke} from '../../bridge';
import {openBrowserTab} from '../../store';
import {relativeLabel} from '../../relativeTime';
import {DiffEditorView, patchEditorModel, type DiffLineExtras} from '../FileDiffEditor';
import {CheckStateIcon, GitCounts, GitStatusBadge, QueuedIcon, ReviewStatePill} from '../GitStatus';
import {reviewTone} from '../../gitStatus';
import {MarkdownTable} from '../MarkdownTable';
import {ResourceState} from '../ResourceState';
import {cleanIpcError} from '../resourceErrors';
import {safeUrl} from '../MessageBody';
import {CheckLogDisclosure, CiRepairControls} from '../CiRepair';
import {useStoreSelector} from '../../useStore';
import type {ForgeTerms} from '../../../shared/forge';

export interface Query<T> {value?: T; error?: string; loading: boolean; reload: () => Promise<void>}
/** One GitHub read: first load uses the runtime cache, `reload` bypasses it. Stale responses are dropped. */
export function useQuery<T>(key: string, load: (refresh: boolean) => Promise<T>): Query<T> {
  const [state, setState] = useState<{value?: T; error?: string; loading: boolean}>({loading: true});
  const token = useRef(0);
  const loader = useRef(load); loader.current = load;
  const run = useCallback(async (refresh: boolean) => {
    const mine = ++token.current;
    setState(previous => ({...previous, loading: true}));
    try { const value = await loader.current(refresh); if (mine === token.current) setState({value, loading: false}); }
    catch (cause) { if (mine === token.current) setState(previous => ({...(previous.value !== undefined ? {value: previous.value} : {}), error: cleanIpcError(cause), loading: false})); }
  }, []);
  useEffect(() => { void run(false); return () => { token.current++; }; }, [key, run]);
  return {...state, reload: useCallback(() => run(true), [run])};
}

const safeLink = (url: string) => safeUrl(url) ?? '';
export function Markdown({text}: {text: string}): React.ReactElement {
  if (!text.trim()) return <p className="pr-muted">No description provided.</p>;
  return <div className="md-body pr-markdown"><ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml urlTransform={safeLink}
    components={{table: ({node: _node, ...props}) => <MarkdownTable {...props}/>, a: ({href, children}) => <a href={href} onClick={event => { event.preventDefault(); if (href) openBrowserTab(href); }}>{children}</a>}}>{text}</ReactMarkdown></div>;
}

export const when = (value: string | null | undefined) => value ? relativeLabel(value) : '';
export function duration(ms?: number): string {
  if (ms === undefined) return '';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes}m ${seconds % 60}s` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

// Conversation ---------------------------------------------------------------

/** The PR's comments and reviews, oldest first, with a comment box. `data` is the panel's one conversation read;
 *  `showBody` opens with the description (the Timeline tab); the Summary tab shows the description on its own. */
export function ConversationSection({folderId, pr, data, showBody = true, showReply = true}: {folderId: string; pr: GitHubPullRequest; data: Query<GitHubConversation>; showBody?: boolean;
  /** The detail view has its own composer (#1331 part 5), so its Summary list shows no comment box. */
  showReply?: boolean}): React.ReactElement {
  const [draft, setDraft] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const items = useMemo(() => {
    const value = data.value; if (!value) return [];
    return [
      ...value.comments.map(comment => ({key: `c${comment.id}`, at: comment.createdAt, author: comment.author, body: comment.body, review: undefined as string | undefined, label: 'commented'})),
      ...value.reviews.filter(review => review.body.trim() || review.state !== 'COMMENTED').map(review => ({key: `r${review.id}`, at: review.submittedAt ?? '', author: review.author, body: review.body,
        review: review.state,
      label: review.state === 'APPROVED' ? 'approved these changes' : review.state === 'CHANGES_REQUESTED' ? 'requested changes' : review.state === 'DISMISSED' ? 'review dismissed' : 'reviewed'})),
    ].sort((a, b) => a.at.localeCompare(b.at));
  }, [data.value]);
  const send = async (event: React.FormEvent) => {
    event.preventDefault(); if (!draft.trim() || busy) return;
    setBusy(true); setError('');
    try { await invoke('github.pr.comment', {folderId, number: pr.number, body: draft}); setDraft(''); await data.reload(); }
    catch (cause) { setError(cleanIpcError(cause)); }
    finally { setBusy(false); }
  };
  return <div className="pr-conversation">
    {showBody && <article className="pr-comment is-body"><header><strong>{pr.author}</strong> <span className="pr-muted">opened {when(pr.createdAt)}</span></header><Markdown text={pr.body}/></article>}
    {data.error && <ResourceState kind="error" message={data.error} onRetry={() => void data.reload()} compact/>}
    {!data.value && !data.error && <ResourceState kind="loading" label="Loading comments" rows={2} compact/>}
    {items.map(item => <article key={item.key} className="pr-comment" data-review={item.review ? reviewTone(item.review) : undefined}><header><strong>{item.author}</strong> {item.review && <ReviewStatePill state={item.review}/>} <span className="pr-muted">{item.label} {when(item.at)}</span></header>{item.body.trim() && <Markdown text={item.body}/>}</article>)}
    {showReply && <form className="pr-reply" onSubmit={event => void send(event)}>
      <textarea value={draft} rows={3} placeholder="Add a comment" aria-label="Add a comment" disabled={busy} onChange={event => setDraft(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void send(event); }}/>
      {error && <p className="pr-error" role="alert">{error}</p>}
      <div className="pr-form-actions"><button type="submit" className="pr-button is-primary" disabled={busy || !draft.trim()}>{busy ? 'Commenting…' : 'Comment'}</button></div>
    </form>}
  </div>;
}

// Checks ---------------------------------------------------------------------

function CheckIcon({check}: {check: GitHubCheck}): React.ReactElement {
  if (check.status === 'queued') return <QueuedIcon/>;
  return <CheckStateIcon check={check}/>;
}

const failingCheck = (check: GitHubCheck) => check.status === 'completed' && !['success', 'skipped', 'neutral', 'stale'].includes(check.conclusion ?? '');

export function ChecksSection({checks, folderId, pr}: {checks: Query<GitHubChecks>; folderId: string; pr: GitHubPullRequest}): React.ReactElement {
  const chatId = useStoreSelector(state => { const chat = state.snapshot?.chats.find(item => item.id === state.activeChatId); return chat?.folderId === folderId ? chat.id : undefined; });
  if (!checks.value) return checks.error ? <ResourceState kind="error" message={checks.error} onRetry={() => void checks.reload()} compact/> : <ResourceState kind="loading" label="Loading checks" rows={3} compact/>;
  const {items, summary} = checks.value;
  if (!items.length) return <ResourceState kind="empty" message="No checks reported for the latest commit." compact/>;
  return <div className="pr-checks">
    <p className="pr-muted" role="status">{summary.passed} passed · {summary.failed} failing · {summary.pending} running{summary.skipped ? ` · ${summary.skipped} skipped` : ''}{checks.error ? ` · ${checks.error}` : ''}</p>
    {pr.state === 'open' && <CiRepairControls folderId={folderId} number={pr.number} failing={summary.failed} chatId={chatId}/>}
    <ul>{items.map(check => <li key={check.id} className="pr-check-item"><div className="pr-check-row">
      <CheckIcon check={check}/>
      <span className="pr-check-name" title={check.name}>{check.name}</span>
      <span className="pr-muted">{check.status !== 'completed' ? (check.status === 'queued' ? 'Queued' : 'Running') : check.conclusion}{check.durationMs !== undefined ? ` · ${duration(check.durationMs)}` : ''}</span>
      {check.url && <button type="button" className="pr-link" onClick={() => openBrowserTab(check.url!)}>Details<ArrowUpRight size={11} aria-hidden="true"/></button>}
    </div>{failingCheck(check) && <CheckLogDisclosure key={`${checks.value!.headSha}:${check.id}`} folderId={folderId} number={pr.number} check={check}/>}</li>)}</ul>
  </div>;
}

// Files + inline review threads ----------------------------------------------

type LineTarget = {path: string; line: number; side: 'LEFT' | 'RIGHT'};
const lineKey = (path: string, side: string, line: number | null) => `${path}\0${side}\0${line ?? ''}`;
const rowTarget = (path: string, row: EditorLine): LineTarget | undefined => row.line == null ? undefined : {path, line: row.line, side: row.kind === 'deleted' ? 'LEFT' : 'RIGHT'};

export function FilesSection({folderId, pr, terms, threadsSupported = true}: {folderId: string; pr: GitHubPullRequest; terms?: ForgeTerms; threadsSupported?: boolean}): React.ReactElement {
  const files = useQuery<GitHubPullFiles>(`files:${folderId}:${pr.number}:${pr.headSha}`, refresh => invoke('github.pr.files', {folderId, number: pr.number, refresh, headSha: pr.headSha}));
  // #329: line threads are GitHub-only; other hosts show the diff without them (and say so).
  const threads = useQuery<{items: GitHubReviewThread[]}>(`threads:${folderId}:${pr.number}:${threadsSupported}`, refresh => threadsSupported ? invoke('github.pr.threads', {folderId, number: pr.number, refresh}) : Promise.resolve({items: []}));
  const byLine = useMemo(() => {
    const map = new Map<string, GitHubReviewThread[]>();
    for (const thread of threads.value?.items ?? []) { const key = lineKey(thread.path, thread.side, thread.line); map.set(key, [...(map.get(key) ?? []), thread]); }
    return map;
  }, [threads.value]);
  // DIF-06: collapse or expand every file at once.
  const [bulk, setBulk] = useState<{open: boolean; n: number}>();
  if (!files.value) return files.error ? <ResourceState kind="error" message={files.error} onRetry={() => void files.reload()} compact/> : <ResourceState kind="loading" label="Loading changed files" rows={4} compact/>;
  return <div className="pr-files">
    {files.value.items.length > 1 && <div className="pr-files-toolbar">
      <button type="button" className="pr-link" onClick={() => setBulk(value => ({open: false, n: (value?.n ?? 0) + 1}))}>Collapse all</button>
      <button type="button" className="pr-link" onClick={() => setBulk(value => ({open: true, n: (value?.n ?? 0) + 1}))}>Expand all</button>
    </div>}
    {threads.error && <p className="pr-error" role="alert">Review comments couldn’t load: {threads.error}</p>}
    {!threadsSupported && <p className="pr-muted" role="note">Line comments are GitHub-only in Muster for now; open this {terms?.noun ?? 'pull request'} on {terms?.label ?? 'its host'} to comment on a line.</p>}
    {files.value.headSha && files.value.headSha !== pr.headSha && <p className="pr-muted" role="note">These changes include the commits pushed after you loaded this {terms?.noun ?? 'pull request'}.</p>}
    {files.value.truncated && <p className="pr-muted" role="note">Showing the first {files.value.items.length} files. Open the {terms?.noun ?? 'pull request'} in the browser for the rest.</p>}
    {files.value.items.map(file => <PullFile key={file.path} folderId={folderId} pr={pr} file={file} byLine={byLine} bulk={bulk} canComment={threadsSupported}
      outdated={(threads.value?.items ?? []).filter(thread => thread.path === file.path && (thread.line == null || thread.isOutdated))} onThreadsChanged={() => void threads.reload()}/>)}
  </div>;
}

function PullFile({folderId, pr, file, byLine, outdated, onThreadsChanged, bulk, canComment = true}: {canComment?: boolean; folderId: string; pr: GitHubPullRequest; file: GitHubPullFile; byLine: Map<string, GitHubReviewThread[]>; outdated: GitHubReviewThread[]; onThreadsChanged: () => void; bulk?: {open: boolean; n: number}}): React.ReactElement {
  const [open, setOpen] = useState(true);
  useEffect(() => { if (bulk) setOpen(bulk.open); }, [bulk?.n]);
  const [composing, setComposing] = useState<LineTarget>();
  const model = useMemo(() => file.patch ? patchEditorModel(file.patch, file.path) : undefined, [file.patch, file.path]);
  const extras: DiffLineExtras = {
    addLabel: 'Comment on line',
    onAdd: pr.state === 'open' && canComment ? row => setComposing(rowTarget(file.path, row)) : undefined,
    render: row => {
      const target = rowTarget(file.path, row); if (!target) return null;
      const list = (byLine.get(lineKey(file.path, target.side, target.line)) ?? []).filter(thread => !thread.isOutdated);
      const drafting = composing && composing.line === target.line && composing.side === target.side;
      if (!list.length && !drafting) return null;
      return <div className="pr-line-threads">
        {list.map(thread => <ReviewThread key={thread.id} folderId={folderId} number={pr.number} thread={thread} onChanged={onThreadsChanged}/>)}
        {drafting && <NewLineComment folderId={folderId} number={pr.number} target={composing!} onDone={posted => { setComposing(undefined); if (posted) onThreadsChanged(); }}/>}
      </div>;
    },
  };
  return <section className="pr-file" aria-label={file.path}>
    <button type="button" className="pr-file-head" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      {open ? <ChevronDown size={13} aria-hidden="true"/> : <ChevronRight size={13} aria-hidden="true"/>}
      <span className="pr-file-path" title={file.previousPath ? `${file.previousPath} → ${file.path}` : file.path}>{file.previousPath ? `${file.previousPath} → ` : ''}{file.path}</span>
      <GitCounts adds={file.additions} dels={file.deletions}/>
      <GitStatusBadge status={file.status}/>
    </button>
    {open && <>
      {outdated.length > 0 && <div className="pr-line-threads is-outdated"><p className="pr-muted">Outdated comments</p>{outdated.map(thread => <ReviewThread key={thread.id} folderId={folderId} number={pr.number} thread={thread} onChanged={onThreadsChanged}/>)}</div>}
      {model ? <DiffEditorView model={model} path={file.path} folderId={folderId} maxHeight={null} fold lineExtras={extras} label={`Changes in ${file.path}`}/>
        : <p className="pr-muted pr-file-empty">{file.status === 'renamed' ? 'Renamed without changes.' : 'Binary or large file: no inline diff.'}</p>}
    </>}
  </section>;
}

export function ReviewThread({folderId, number, thread, onChanged}: {folderId: string; number: number; thread: GitHubReviewThread; onChanged: () => void}): React.ReactElement {
  const [expanded, setExpanded] = useState(!thread.isResolved);
  const [reply, setReply] = useState(''), [replying, setReplying] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const act = async (action: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await action(); onChanged(); return true; } catch (cause) { setError(cleanIpcError(cause)); return false; } finally { setBusy(false); }
  };
  const first = thread.comments[0];
  return <div className="pr-thread" data-resolved={thread.isResolved || undefined}>
    <button type="button" className="pr-thread-head" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
      <MessageSquare size={12} aria-hidden="true"/>
      <span>{first ? `${first.author}` : 'Thread'}{thread.comments.length > 1 ? ` + ${thread.comments.length - 1} repl${thread.comments.length === 2 ? 'y' : 'ies'}` : ''}</span>
      {thread.isResolved && <span className="pr-badge is-muted">Resolved</span>}
      {thread.isOutdated && <span className="pr-badge is-muted">Outdated</span>}
    </button>
    {expanded && <>
      {thread.comments.map(comment => <article key={comment.id} className="pr-comment is-inline"><header><strong>{comment.author}</strong> <span className="pr-muted">{when(comment.createdAt)}</span></header><Markdown text={comment.body}/></article>)}
      {replying ? <form className="pr-reply" onSubmit={event => { event.preventDefault(); void act(() => invoke('github.pr.reply', {folderId, number, threadId: thread.id, body: reply})).then(ok => { if (ok) { setReply(''); setReplying(false); } }); }}>
        <textarea value={reply} rows={2} autoFocus placeholder="Reply" aria-label="Reply" disabled={busy} onChange={event => setReply(event.target.value)}/>
        <div className="pr-form-actions">
          <button type="button" className="pr-button is-quiet" onClick={() => setReplying(false)}>Cancel</button>
          <button type="submit" className="pr-button is-primary" disabled={busy || !reply.trim()}>{busy ? 'Replying…' : 'Reply'}</button>
        </div>
      </form> : <div className="pr-thread-actions">
        {thread.viewerCanReply && <button type="button" className="pr-link" onClick={() => setReplying(true)}>Reply</button>}
        {thread.isResolved ? thread.viewerCanUnresolve && <button type="button" className="pr-link" disabled={busy} onClick={() => void act(() => invoke('github.pr.resolve', {folderId, number, threadId: thread.id, resolved: false}))}>Unresolve</button>
          : thread.viewerCanResolve && <button type="button" className="pr-link" disabled={busy} onClick={() => void act(() => invoke('github.pr.resolve', {folderId, number, threadId: thread.id, resolved: true}))}>Resolve conversation</button>}
      </div>}
      {error && <p className="pr-error" role="alert">{error}</p>}
    </>}
  </div>;
}

function NewLineComment({folderId, number, target, onDone}: {folderId: string; number: number; target: LineTarget; onDone: (posted: boolean) => void}): React.ReactElement {
  const [body, setBody] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); if (!body.trim() || busy) return;
    setBusy(true); setError('');
    try { await invoke('github.pr.reviewComment', {folderId, number, ...target, body}); onDone(true); }
    catch (cause) { setError(cleanIpcError(cause)); setBusy(false); }
  };
  return <form className="pr-reply pr-thread" onSubmit={event => void submit(event)} aria-label={`Comment on line ${target.line}`}>
    <textarea value={body} rows={3} autoFocus placeholder={`Comment on ${target.side === 'LEFT' ? 'removed ' : ''}line ${target.line}`} aria-label="Line comment" disabled={busy} onChange={event => setBody(event.target.value)}
      onKeyDown={event => { if (event.key === 'Escape') onDone(false); if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) void submit(event); }}/>
    {error && <p className="pr-error" role="alert">{error}</p>}
    <div className="pr-form-actions">
      <button type="button" className="pr-button is-quiet" onClick={() => onDone(false)}>Cancel</button>
      <button type="submit" className="pr-button is-primary" disabled={busy || !body.trim()}>{busy ? 'Commenting…' : 'Comment'}</button>
    </div>
  </form>;
}

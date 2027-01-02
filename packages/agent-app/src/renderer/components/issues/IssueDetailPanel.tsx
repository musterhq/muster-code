/**
 * #1331 Issues screen: one issue beside the list. Repository and number (opens on GitHub), the state menu (close as
 * Completed, Not planned or Duplicate, or Reopen), Link to chat and the Linked from n chats chip, refresh, an inline title edit, the description with its reactions and
 * its own edit, labels and assignees with their pickers, linked pull requests ("Closes this issue"), the activity (events
 * as one-liners, comments as cards, older comments on request) and the comment box at the foot. While the issue loads, the
 * row it was opened from stands in; when it cannot be read, the panel says so with Retry and Open on GitHub.
 *
 * Portions derived from T3 Code (apps/web/src/components/issue/IssueDetailPanel.tsx at 62a7f1bc), Copyright (c) 2026
 * T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md.
 */
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Menu} from '@base-ui/react/menu';
import {ChevronDown, CircleDot, ExternalLink, GitPullRequest, Pencil, RefreshCw, Tag, Users} from 'lucide-react';
import type {IssueComment, IssueDetail, IssueEvent, IssueLinkedPullRequest, IssueRow, IssueState, IssueStateTarget} from '../../../shared/domains/github-protocol';
import {invoke} from '../../bridge';
import {agoLabel, exactTime} from '../../relativeTime';
import {openBrowserTab} from '../../store';
import {cleanIpcError} from '../resourceErrors';
import {PrStateIcon} from '../GitStatus';
import {PullRequestsUnavailableState} from '../pulls/PullRequestListEmptyState';
import {PullRequestLabelChip} from '../pulls/pullRequestPresentation';
import {IssueAssigneePicker, IssueLabelPicker} from './IssueCandidatePicker';
import {LinkedChatsChip, LinkToChatButton} from '../links';
import {IssueCommentComposer} from './IssueCommentComposer';
import {IssueDetailGhost} from './IssueDetailGhost';
import {issueEntryKey, issueEventSentence, issueStateChoices} from './issueList.logic';
import {IssueActor, IssueMarkdown, IssueReactions} from './IssueParts';
import {issueStatePresentation} from './issuePresentation';
import {issueFailure} from './issueToasts';

interface DetailState {detail: IssueDetail | null; error: string | null; loading: boolean}

/** The issue, read when the panel opens and on Refresh; never polled, so nothing is read behind the person's back. */
export function useIssueDetail(folderId: string, number: number) {
  const [state, setState] = useState<DetailState>({detail: null, error: null, loading: true});
  const ticket = useRef(0);
  const load = useCallback(async (refresh: boolean) => {
    const mine = ++ticket.current;
    setState(previous => ({...previous, loading: true}));
    try {
      const detail = await invoke('github.issue.get', {folderId, number, ...(refresh ? {refresh: true} : {})});
      if (mine === ticket.current) setState({detail, error: null, loading: false});
    } catch (cause) {
      if (mine === ticket.current) setState(previous => ({...previous, error: cleanIpcError(cause), loading: false}));
    }
  }, [folderId, number]);
  useEffect(() => { void load(false); return () => { ticket.current++; }; }, [load]);
  const patch = useCallback((change: Partial<IssueDetail>) => setState(previous => previous.detail ? {...previous, detail: {...previous.detail, ...change}} : previous), []);
  return {...state, reload: useCallback(() => load(true), [load]), patch};
}

function StateMenu({state, states, allowed, busy, onMove}: {state: IssueState; states: ReadonlyArray<IssueState>; allowed: boolean; busy: boolean; onMove: (target: IssueStateTarget) => void}) {
  const current = issueStatePresentation(state);
  const choices = allowed ? issueStateChoices(state, states) : [];
  const icon = <current.Icon size={13} aria-hidden="true" className={`issue-state is-${current.tone}`}/>;
  if (choices.length === 0) return <span className="issue-state-chip is-static">{icon}{current.label}</span>;
  return <Menu.Root>
    <Menu.Trigger className="issue-state-chip" aria-label={`Issue state, ${current.label}`} disabled={busy}>{icon}{current.label}<ChevronDown size={12} aria-hidden="true"/></Menu.Trigger>
    <Menu.Portal><Menu.Positioner side="bottom" align="end" sideOffset={4} className="ui-menu-positioner">
      <Menu.Popup className="ui-menu pulls-menu">
        {choices.map(choice => {
          const look = issueStatePresentation(choice.state);
          return <Menu.Item key={choice.target} onClick={() => onMove(choice.target)}>
            <look.Icon size={14} aria-hidden="true" className={`issue-state is-${look.tone}`}/><span className="pulls-menu-text">{choice.label}</span>
          </Menu.Item>;
        })}
      </Menu.Popup>
    </Menu.Positioner></Menu.Portal>
  </Menu.Root>;
}

function LinkedPullRequestRow({link, repository, onOpen}: {link: IssueLinkedPullRequest; repository: string; onOpen: (link: IssueLinkedPullRequest) => void}) {
  return <button type="button" className="issue-linked-row" onClick={() => onOpen(link)}>
    <PrStateIcon state={link.state} draft={link.isDraft} size={15}/>
    <span className="issue-linked-title" dir="auto">{link.title}</span>
    <span className="issue-linked-meta">
      {link.closesIssue && <span>Closes this issue</span>}
      <span className="issue-linked-number">{link.repository.toLowerCase() === repository.toLowerCase() ? '' : link.repository}#{link.number}</span>
    </span>
  </button>;
}

/** An event's sentence, its source a link where GitHub named one. */
function EventText({event, onOpen}: {event: IssueEvent; onOpen: (url: string, reference: NonNullable<IssueEvent['reference']>) => void}) {
  const sentence = issueEventSentence(event);
  const source = event.reference;
  const at = event.detail === null ? -1 : sentence.indexOf(event.detail);
  if (!source || event.detail === null || at < 0) return <span>{sentence}</span>;
  return <span>{sentence.slice(0, at)}<a href={source.url} className="issue-inline-link" onClick={click => { click.preventDefault(); onOpen(source.url, source); }}>{event.detail}</a>{sentence.slice(at + event.detail.length)}</span>;
}

function When({at}: {at: string}) {
  return at ? <time dateTime={at} title={exactTime(at)}>{agoLabel(at)}</time> : null;
}

type TimelineItem = {kind: 'comment'; at: number; comment: IssueComment} | {kind: 'event'; at: number; event: IssueEvent};

export function IssueDetailPanel({folderId, number, url, seed, onOpenPullRequest, onWritten}: {
  folderId: string;
  number: number;
  /** The link this issue was opened from, for Open on GitHub when it cannot be read. */
  url?: string | undefined;
  /** The list row this issue was opened from, shown until the detail arrives. */
  seed: IssueRow | null;
  /** Opens a linked pull request of the same repository beside the list; any other goes to the browser. */
  onOpenPullRequest?: (link: IssueLinkedPullRequest) => void;
  /** A write went through: the list reads its rows again. */
  onWritten?: () => void;
}) {
  const {detail, error, loading, reload, patch} = useIssueDetail(folderId, number);
  const [editing, setEditing] = useState<{title: boolean; body: boolean}>({title: false, body: false});
  const [titleDraft, setTitleDraft] = useState('');
  const [bodyDraft, setBodyDraft] = useState('');
  const [saving, setSaving] = useState({title: false, body: false});
  const [changingState, setChangingState] = useState(false);
  const [older, setOlder] = useState<{comments: IssueComment[]; cursor: string | null | undefined; loading: boolean}>({comments: [], cursor: undefined, loading: false});
  const editTitleRef = useRef<HTMLButtonElement>(null);

  if (detail === null) {
    const hostUrl = url ?? seed?.url;
    if (error !== null && !loading) {
      return <div className="issue-panel is-error">
        <PullRequestsUnavailableState icon={<CircleDot size={18}/>} title="Could not load this issue" error={error} onRetry={() => void reload()} refreshing={loading}>
          {hostUrl && <button type="button" className="pulls-button" onClick={() => openBrowserTab(hostUrl)}><ExternalLink size={13} aria-hidden="true"/>Open on GitHub</button>}
        </PullRequestsUnavailableState>
      </div>;
    }
    return <div className="issue-panel"><IssueDetailGhost seed={seed}/></div>;
  }

  const comments = [...older.comments, ...detail.comments];
  const cursor = older.cursor === undefined ? detail.commentsCursor : older.cursor;
  const timeline: TimelineItem[] = [
    ...comments.map((comment): TimelineItem => ({kind: 'comment', at: Date.parse(comment.createdAt), comment})),
    ...detail.events.map((event): TimelineItem => ({kind: 'event', at: Date.parse(event.createdAt), event})),
  ].sort((a, b) => a.at - b.at);
  const blocked = detail.permissions.comment ? null : 'You cannot comment here.';

  const save = async (field: 'title' | 'body', value: string) => {
    setSaving(current => ({...current, [field]: true}));
    try {
      const answer = await invoke('github.issue.update', {folderId, number, [field]: value});
      patch(field === 'title' ? {title: answer.title} : {body: answer.body});
      onWritten?.();
      setEditing(current => ({...current, [field]: false}));
      if (field === 'title') requestAnimationFrame(() => editTitleRef.current?.focus({preventScroll: true}));
    } catch (cause) {
      issueFailure('The issue could not be updated', cause);
    } finally {
      setSaving(current => ({...current, [field]: false}));
    }
  };
  const moveTo = async (target: IssueStateTarget) => {
    if (changingState) return;
    setChangingState(true);
    try {
      const answer = await invoke('github.issue.setState', {folderId, number, state: target});
      patch({state: answer.state, closedAt: answer.state.category === 'closed' ? new Date().toISOString() : null});
      void reload();
      onWritten?.();
    } catch (cause) {
      issueFailure('The state could not be changed', cause);
    } finally {
      setChangingState(false);
    }
  };
  const loadOlder = async () => {
    if (!cursor || older.loading) return;
    setOlder(current => ({...current, loading: true}));
    try {
      const page = await invoke('github.issue.comments', {folderId, number, before: cursor});
      setOlder(current => ({comments: [...page.comments, ...current.comments], cursor: page.cursor, loading: false}));
    } catch (cause) {
      setOlder(current => ({...current, loading: false}));
      issueFailure('Older comments could not be read', cause);
    }
  };
  const openLinked = (link: IssueLinkedPullRequest) => {
    if (onOpenPullRequest && link.repository.toLowerCase() === detail.repository.toLowerCase()) onOpenPullRequest(link);
    else openBrowserTab(link.url);
  };
  const openReference = (href: string, reference: NonNullable<IssueEvent['reference']>) => {
    if (reference.kind === 'pull-request' && onOpenPullRequest && reference.repository.toLowerCase() === detail.repository.toLowerCase()) {
      const link = detail.linkedPullRequests.find(item => item.number === reference.number && item.repository.toLowerCase() === reference.repository.toLowerCase());
      if (link) { onOpenPullRequest(link); return; }
    }
    openBrowserTab(href);
  };

  return <div className="issue-panel">
    <div className="issue-scroll">
      <header className="issue-head">
        <div className="issue-crumbs">
          <span className="issue-scope">{detail.repository}</span>
          <button type="button" className={`issue-key issue-state is-${issueStatePresentation(detail.state).tone}`} aria-label={`Open #${detail.number} on GitHub`} title={`Open #${detail.number} on GitHub`} onClick={() => openBrowserTab(detail.url)}>
            #{detail.number}<ExternalLink size={10} aria-hidden="true"/>
          </button>
          <span className="issue-head-spacer"/>
          <StateMenu state={detail.state} states={detail.states} allowed={detail.permissions.setState} busy={changingState} onMove={target => void moveTo(target)}/>
          <LinkToChatButton target={{kind: 'issue', host: detail.host, repo: detail.repository, number: detail.number}}/>
          <LinkedChatsChip target={{kind: 'issue', host: detail.host, repo: detail.repository, number: detail.number}}/>
          <button type="button" className="icon-button" aria-label="Refresh issue" title="Refresh issue" disabled={loading} onClick={() => { setOlder({comments: [], cursor: undefined, loading: false}); void reload(); }}>
            <RefreshCw size={14} className={loading ? 'is-spinning' : undefined}/>
          </button>
        </div>
        {error !== null && !loading && <div className="issue-alert" role="alert"><strong>Could not refresh this issue</strong><span>{error}</span></div>}
        {editing.title ? <form className="issue-title-form" onSubmit={event => {
          event.preventDefault();
          const next = titleDraft.trim();
          if (next && next !== detail.title) void save('title', next); else setEditing(current => ({...current, title: false}));
        }}>
          <input type="text" autoFocus aria-label="Issue title" dir="auto" value={titleDraft} disabled={saving.title} onChange={event => setTitleDraft(event.target.value)}
            onKeyDown={event => {
              if (event.key !== 'Escape') return;
              event.stopPropagation();
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              event.preventDefault();
              setEditing(current => ({...current, title: false}));
            }}/>
          <button type="submit" className="pulls-button is-primary" disabled={saving.title}>Save</button>
          <button type="button" className="pulls-button" disabled={saving.title} onClick={() => setEditing(current => ({...current, title: false}))}>Cancel</button>
        </form> : <div className="issue-title-row">
          <h2 className="issue-title" dir="auto">{detail.title}</h2>
          {detail.permissions.edit && <button ref={editTitleRef} type="button" className="icon-button issue-edit" aria-label="Edit title" title="Edit title" onClick={() => { setTitleDraft(detail.title); setEditing(current => ({...current, title: true})); }}><Pencil size={13}/></button>}
        </div>}
        <p className="issue-meta">
          <IssueActor actor={detail.author}/>
          {detail.createdAt && <span>opened <When at={detail.createdAt}/></span>}
          {detail.closedAt && <span>closed <When at={detail.closedAt}/></span>}
          {!detail.permissions.edit && !detail.permissions.comment && <span>Read-only</span>}
        </p>
      </header>

      <section className="issue-section" aria-label="Description">
        <div className="issue-section-head"><h3>Description</h3>
          {detail.permissions.edit && !editing.body && <button type="button" className="icon-button issue-edit" aria-label="Edit description" title="Edit description" onClick={() => { setBodyDraft(detail.body); setEditing(current => ({...current, body: true})); }}><Pencil size={13}/></button>}
        </div>
        {editing.body ? <form className="issue-body-form" onSubmit={event => { event.preventDefault(); if (bodyDraft !== detail.body) void save('body', bodyDraft); else setEditing(current => ({...current, body: false})); }}>
          <textarea autoFocus aria-label="Description" dir="auto" rows={8} value={bodyDraft} disabled={saving.body} onChange={event => setBodyDraft(event.target.value)}
            onKeyDown={event => { if (event.key === 'Escape' && !event.nativeEvent.isComposing) { event.stopPropagation(); setEditing(current => ({...current, body: false})); } }}/>
          <div className="issue-form-actions">
            <button type="button" className="pulls-button" disabled={saving.body} onClick={() => setEditing(current => ({...current, body: false}))}>Cancel</button>
            <button type="submit" className="pulls-button is-primary" disabled={saving.body}>Save</button>
          </div>
        </form> : detail.body.trim() ? <IssueMarkdown text={detail.body}/> : <p className="issue-muted"><em>No description provided.</em></p>}
        <IssueReactions reactions={detail.reactions}/>
      </section>

      <div className="issue-facts">
        <div className="issue-fact"><span className="issue-fact-label"><Tag size={14} aria-hidden="true"/>Labels</span>
          <span className="issue-fact-value">
            {detail.labels.length === 0 ? <span className="issue-muted">None</span> : detail.labels.map(label => <PullRequestLabelChip key={label.name} label={label}/>)}
            <IssueLabelPicker folderId={folderId} number={number} labels={detail.labels} allowed={detail.permissions.labels}
              disabledReason="Changing labels needs triage access on this tracker." onChanged={labels => { patch({labels}); onWritten?.(); }}/>
          </span>
        </div>
        <div className="issue-fact"><span className="issue-fact-label"><Users size={14} aria-hidden="true"/>Assignees</span>
          <span className="issue-fact-value">
            {detail.assignees.length === 0 ? <span className="issue-muted">None</span> : detail.assignees.map(actor => <IssueActor key={actor.login} actor={actor}/>)}
            <IssueAssigneePicker folderId={folderId} number={number} assignees={detail.assignees} allowed={detail.permissions.assignees}
              disabledReason="Changing assignees needs triage access on this tracker." onChanged={assignees => { patch({assignees}); onWritten?.(); }}/>
          </span>
        </div>
      </div>

      {detail.linkedPullRequests.length > 0 && <section className="issue-section" aria-label="Linked pull requests">
        <div className="issue-section-head"><h3><GitPullRequest size={13} aria-hidden="true"/>Linked pull requests</h3></div>
        <div className="issue-linked">{detail.linkedPullRequests.map(link => <LinkedPullRequestRow key={`${link.repository}#${link.number}`} link={link} repository={detail.repository} onOpen={openLinked}/>)}</div>
      </section>}

      <section className="issue-section" aria-label="Activity">
        <div className="issue-section-head"><h3>{detail.commentCount > 0 ? `Activity (${detail.commentCount})` : 'Activity'}</h3></div>
        <div className="issue-activity">
          {cursor && <button type="button" className="pulls-button issue-older" disabled={older.loading} onClick={() => void loadOlder()}>{older.loading ? 'Loading…' : 'Load older comments'}</button>}
          {timeline.length === 0 && <p className="issue-muted">Nothing has happened here yet.</p>}
          {timeline.map(item => item.kind === 'comment'
            ? <article key={`c:${item.comment.id}`} className="issue-comment">
              <h4 className="issue-meta"><IssueActor actor={item.comment.author}/>
                {item.comment.url ? <a href={item.comment.url} className="issue-inline-link" onClick={event => { event.preventDefault(); openBrowserTab(item.comment.url!); }}><When at={item.comment.createdAt}/></a> : <When at={item.comment.createdAt}/>}
              </h4>
              {item.comment.body.trim() ? <IssueMarkdown text={item.comment.body}/> : <p className="issue-muted"><em>No description provided.</em></p>}
              <IssueReactions reactions={item.comment.reactions}/>
            </article>
            : <p key={`e:${item.event.id}`} className="issue-meta issue-event"><IssueActor actor={item.event.actor}/><EventText event={item.event} onOpen={openReference}/><When at={item.event.createdAt}/></p>)}
        </div>
      </section>
    </div>
    <IssueCommentComposer key={issueEntryKey(detail)} folderId={folderId} number={number} draftKey={issueEntryKey(detail)} blocked={blocked}
      onPosted={comment => { patch({comments: [...detail.comments, comment], commentCount: detail.commentCount + 1}); void reload(); onWritten?.(); }}/>
  </div>;
}

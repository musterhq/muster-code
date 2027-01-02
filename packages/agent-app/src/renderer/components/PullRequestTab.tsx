import {linkCreatedPull} from '../chatLinks';
import React, {useEffect, useRef, useState} from 'react';
import {ArrowUpRight, GitPullRequest, Loader2} from 'lucide-react';
import type {GitHubCreateDraft, GitHubRepo} from '../../shared/domains/github-protocol';
import {invoke} from '../bridge';
import {activeChat, closeTab, notifySuccess, openBrowserTab, openPullRequestTab, type WorkspaceTab} from '../store';
import {ResourceState} from './ResourceState';
import {cleanIpcError} from './resourceErrors';
import './pull-request.css';
import {forgeTerms} from '../../shared/forge';
import {useQuery} from './pulls/PullRequestSections';
import {PullRequestDetail, type PullRequestSection} from './pulls/PullRequestDetail';
/** Re-exported so the Pull requests screen's slot loads the detail view from this same lazy chunk. */
export {PullRequestDetail};

// ---------------------------------------------------------------------------
// Entry

/** The Git tab's Pull request segment: the create form (no number) or a PR's review surface. `section` jumps to a
 *  section (the CI banner's "View checks"); each new request carries a fresh `n`. */
export function PullRequestTab({tab, section}: {tab: WorkspaceTab; section?: {section: PullRequestSection; n: number}}): React.ReactElement {
  const folderId = tab.folderId!;
  // #1331: one detail view for the Git tab's segment and a `pull:` tab opened from a link; both sit in the resource pane.
  return <div className="pr-tab">{tab.prNumber
    ? <PullRequestDetail key={tab.id + tab.prNumber} folderId={folderId} number={tab.prNumber} context="pane" {...(section ? {jump: section} : {})}
      {...(tab.id.startsWith('pull:') && tab.url ? {expectedUrl: tab.url} : {})} {...(tab.chatId ? {originChatId: tab.chatId} : {})}/>
    : <CreatePullRequest folderId={folderId} tabId={tab.id}/>}</div>;
}
/** Leaving the create form: the PR opens in the same Git tab (a legacy standalone tab closes). */
function leaveCreate(tabId: string, folderId: string, number: number, title: string): void {
  openPullRequestTab(folderId, number, title);
  if (!tabId.startsWith('git:')) closeTab(tabId);
}

// ---------------------------------------------------------------------------
// Create (GIT-07)

function CreatePullRequest({folderId, tabId}: {folderId: string; tabId: string}): React.ReactElement {
  const repoInfo = useQuery<GitHubRepo>(`repo:${folderId}`, refresh => invoke('github.repo', {folderId, refresh}));
  const terms = forgeTerms(repoInfo.value?.forge);
  const [base, setBase] = useState<string>();
  const draft = useQuery<GitHubCreateDraft>(`draft:${folderId}:${base ?? ''}`, () => invoke('github.pr.draft', {folderId, ...(base ? {base} : {})}));
  const [title, setTitle] = useState(''), [body, setBody] = useState(''), [isDraft, setIsDraft] = useState(false);
  const edited = useRef(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const value = draft.value;
  // Prefill from commits until the user types; a new base re-prefills an untouched form.
  useEffect(() => { if (value?.available && !edited.current) { setTitle(value.title); setBody(value.body); } }, [value]);
  if (!value) return draft.error ? <ResourceState kind="error" message={draft.error} onRetry={() => void draft.reload()}/> : <ResourceState kind="loading" label="Preparing pull request" rows={4}/>;
  if (!value.available) return <ResourceState kind="error" message={value.reason ?? 'Pull requests aren’t available here.'} onRetry={() => void draft.reload()}>
    {value.compareUrl && <button type="button" onClick={() => openBrowserTab(value.compareUrl!)}><ArrowUpRight size={12} aria-hidden="true"/>Open compare page</button>}
  </ResourceState>;
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !title.trim()) return;
    setBusy(true); setError('');
    try {
      const origin=activeChat();
      const pr = await invoke('github.pr.create', {folderId, base: value.base, title, body, draft: isDraft, push: true});
      if(origin?.folderId===folderId)void linkCreatedPull(origin.id,folderId,pr);
      notifySuccess(`Opened pull request #${pr.number}`);
      leaveCreate(tabId, folderId, pr.number, pr.title);
    } catch (cause) { setError(cleanIpcError(cause)); }
    finally { setBusy(false); }
  };
  return <form className="pr-create" onSubmit={event => void submit(event)} aria-label={`Create ${terms.noun}`}>
    <header className="pr-create-head"><GitPullRequest size={16} aria-hidden="true"/><h2>New {terms.noun}</h2></header>
    {value.existing && <div className="pr-notice" role="status">
      <span>This branch already has an open {terms.noun}: {terms.sigil}{value.existing.number} {value.existing.title}</span>
      <button type="button" onClick={() => leaveCreate(tabId, folderId, value.existing!.number, value.existing!.title)}>Open it</button>
    </div>}
    <div className="pr-branches">
      <label className="pr-field-inline">Merge into
        <select value={value.base} disabled={busy} onChange={event => setBase(event.target.value)} aria-label="Base branch">
          {value.bases.map(name => <option key={name} value={name}>{name}</option>)}
          {!value.bases.includes(value.base) && <option value={value.base}>{value.base}</option>}
        </select>
      </label>
      <span className="pr-muted">from</span><code className="pr-ref" title={value.head}>{value.head}</code>
    </div>
    <label className="pr-field">Title
      <input value={title} disabled={busy} maxLength={256} required onChange={event => { edited.current = true; setTitle(event.target.value); }}/>
    </label>
    <label className="pr-field">Description
      <textarea value={body} disabled={busy} rows={8} placeholder="What changed, and why?" onChange={event => { edited.current = true; setBody(event.target.value); }}/>
    </label>
    <label className="pr-check"><input type="checkbox" checked={isDraft} disabled={busy} onChange={event => setIsDraft(event.target.checked)}/>Create as draft</label>
    {value.needsPush && <p className="pr-muted" role="note">Publishes <code>{value.head}</code>{value.pushRemote ? <> to <code>{value.pushRemote}</code></> : null} first.</p>}
    {error && <p className="pr-error" role="alert">{error}</p>}
    <div className="pr-form-actions">
      {value.compareUrl && <button type="button" className="pr-button is-quiet" onClick={() => openBrowserTab(value.compareUrl!)}><ArrowUpRight size={12} aria-hidden="true"/>Open in browser</button>}
      <button type="submit" className="pr-button is-primary" disabled={busy || !title.trim()}>{busy ? <><Loader2 size={12} className="pr-spin" aria-hidden="true"/>{value.needsPush ? 'Pushing…' : 'Creating…'}</> : isDraft ? `Create draft ${terms.noun}` : `Create ${terms.noun}`}</button>
    </div>
  </form>;
}

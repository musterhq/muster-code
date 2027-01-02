/**
 * Portions derived from T3 Code (apps/web/src/components/pullRequest/PullRequestDetailPanel.tsx at 62a7f1bc),
 * Copyright (c) 2026 T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md; the full license text is in licenses/t3code-MIT.txt.
 *
 * #1331: one pull request detail view, used on a page (with maximize and close) and in the chat's resource pane.
 * - Header: crumbs, inline title rename, author and branches; it condenses to one line once the title scrolls away.
 * - One primary control (resolvePullRequestPrimaryControl), Approve on someone else's PR, Check out, and the ⋯ menu.
 *   Merge, Approve and Close confirm in place; a blocked merge stays focusable with its reason and never arms.
 * - Tabs: Summary · Timeline · Code, with the checks popover at the right of the tab bar.
 * - #1317 is kept: the reviewed head stays pinned after a push ("New commits were pushed" → Load new commits), Merge waits
 *   while the head is stale and sends the reviewed head, the checks stay on that head meanwhile, on your own PR the
 *   review is Comment only, and the CI status follows the newest check results (a CI repair's own reading included).
 */
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {ChevronDown, ChevronRight, Maximize2, MessageSquare, Minimize2, Pencil, Tag, TriangleAlert, Users, X} from 'lucide-react';
import type {
  GitHubChecks, GitHubConversation, GitHubMergeMethod, GitHubMergeRules, GitHubPullRequest, GitHubRepo, GitHubReviewThread, GitHubUpdateMethod, PullRequestActivity,
} from '../../../shared/domains/github-protocol';
import {forgeFeatures, forgeTerms} from '../../../shared/forge';
import {invoke} from '../../bridge';
import {updateLinkedPulls} from '../../chatLinks';
import {parseChatLinkUrl} from '../../../shared/chat-links';
import {LinkToChatButton} from '../links/LinkToChatPalette';
import {LinkedChatsChip} from '../links/LinkedChatsChip';
import {startActiveInterval} from '../../windowActivity';
import {createChat, notifySuccess, openBrowserTab, selectChat} from '../../store';
import {useStoreSelector} from '../../useStore';
import {latestChecks, pinReviewedHead, viewerIsAuthor} from '../../pullRequestReview';
import {useCiRepair} from '../CiRepair';
import {ConfirmSheet} from '../ConfirmSheet';
import {PrStateIcon, ReviewStatePill} from '../GitStatus';
import {ResourceState} from '../ResourceState';
import {cleanIpcError} from '../resourceErrors';
import {Tip} from '../Tooltip';
import {ChecksSection, ConversationSection, Markdown, useQuery} from './PullRequestSections';
import {PullRequestComposer} from './PullRequestComposer';
import {PullRequestLabelPicker, PullRequestReviewerPicker} from './PullRequestPickers';
import {PullRequestTimeline, TimelineOrderToggle, readTimelineOrder, saveTimelineOrder, type TimelineOrder} from './PullRequestTimeline';
import {PullRequestCodeTab} from './PullRequestCodeTab';
import {PullRequestActionsMenu} from './PullRequestActionsMenu';
import {PullRequestChecksPopover} from './PullRequestChecksPopover';
import {
  PullRequestApproveAction, PullRequestCheckoutMenu, PullRequestPrimaryAction, PullRequestResolveConflictsButton, type PerformPullRequestAction,
} from './PullRequestDetailActions';
import {
  PullRequestBaseBranch, PullRequestCondensedLine, PullRequestDetailCrumbs, PullRequestDetailHeaderBody, PullRequestTitleEditor,
} from './PullRequestHeader';
import {PullRequestToasts, usePullRequestToasts} from './PullRequestToasts';
import {
  ACTION_FAILURE_HINTS, PULL_REQUEST_MERGE_METHOD_LABELS, actionFailureLabels, actionSuccessLabels, checksCaution, checksStateFromSummary,
  pullRequestCheckoutCommand, pullRequestChecksState, pullRequestMergeability, readableFailure, resolveMergeBlockedReason,
  resolvePullRequestMergeMethod, resolvePullRequestPrimaryControl, summarizeCheckCounts, summarizePullRequestChecks, type PullRequestAction,
} from './pullRequestDetail.logic';
import './pull-request-detail.css';
import '../pull-request.css';

export type PullRequestSection = 'conversation' | 'checks' | 'files';
export type PullRequestDetailTab = 'summary' | 'timeline' | 'code';
const TABS: ReadonlyArray<{value: PullRequestDetailTab; label: string}> = [
  {value: 'summary', label: 'Summary'}, {value: 'timeline', label: 'Timeline'}, {value: 'code', label: 'Code'},
];

export interface PullRequestDetailProps {
  folderId: string;
  number: number;
  /** `page`: a screen of its own (part 1's list), with maximize and close. `pane`: a tab in the chat's resource pane. */
  context?: 'page' | 'pane';
  /** The link the tab was opened from: a folder that now points at another repository says so instead. */
  expectedUrl?: string;
  /** The chat this pull request was opened from, offered as a way back. */
  originChatId?: string;
  /** Jump to a section (the CI banner's "View checks"); each request carries a fresh `n`. */
  jump?: {section: PullRequestSection; n: number};
  onClose?: () => void;
  onMaximize?: () => void;
  maximized?: boolean;
}

const MERGE_METHOD_KEY = 'muster.pulls.mergeMethod.v1';
function rememberedMethod(repo: string | undefined): GitHubMergeMethod | null {
  if (!repo) return null;
  try { const value = (JSON.parse(localStorage.getItem(MERGE_METHOD_KEY) ?? '{}') as Record<string, unknown>)[repo]; return value === 'merge' || value === 'squash' || value === 'rebase' ? value : null; } catch { return null; }
}
function rememberMethod(repo: string | undefined, method: GitHubMergeMethod): void {
  if (!repo) return;
  try { const all = JSON.parse(localStorage.getItem(MERGE_METHOD_KEY) ?? '{}') as Record<string, unknown>; all[repo] = method; localStorage.setItem(MERGE_METHOD_KEY, JSON.stringify(all)); } catch { /* this session only */ }
}
const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform ?? '');
const NO_RULES: GitHubMergeRules = {requiresConversationResolution: false, unresolvedThreads: 0, unresolvedThreadsBlockMerge: false};

export function PullRequestDetail(props: PullRequestDetailProps): React.ReactElement {
  const {folderId, number, context = 'pane', jump} = props;
  const pr = useQuery<GitHubPullRequest>(`pr:${folderId}:${number}`, refresh => invoke('github.pr.get', {folderId, number, refresh, detail: true}));
  const repo = useQuery<GitHubRepo>(`repo:${folderId}:viewer`, refresh => invoke('github.repo', {folderId, refresh, viewer: true}));
  const terms = forgeTerms(repo.value?.forge);
  const features = forgeFeatures(repo.value?.forge);
  const github = (repo.value?.forge ?? 'github') === 'github';
  // #1317: the head the user loaded. A push by anyone else doesn't swap the pane: it keeps these commits and offers the new ones.
  const [reviewed, setReviewed] = useState<GitHubPullRequest>();
  useEffect(() => { if (pr.value) setReviewed(previous => !previous || previous.headSha === pr.value!.headSha || pr.value!.state !== 'open' ? pr.value : previous); }, [pr.value]);
  const pinned = pr.value ? pinReviewedHead(pr.value, reviewed) : undefined;
  const pinnedHead = pinned?.newHead ? pinned.shown.headSha : undefined;
  // While a newer push waits, the checks stay on the reviewed head too.
  const checks = useQuery<GitHubChecks>(`checks:${folderId}:${number}:${pinnedHead ?? pr.value?.headSha ?? ''}`,
    refresh => invoke('github.pr.checks', {folderId, number, refresh, ...(pinnedHead ? {headSha: pinnedHead} : {})}));
  const rules = useQuery<GitHubMergeRules>(`rules:${folderId}:${number}`, refresh => invoke('github.pr.mergeRules', {folderId, number, refresh}).catch(() => NO_RULES));
  const conversation = useQuery<GitHubConversation>(`conv:${folderId}:${number}`, refresh => invoke('github.pr.conversation', {folderId, number, refresh}));
  // #1331 part 5: the Timeline's review threads and activity (GitHub only; other hosts show comments and reviews).
  const threads = useQuery<{items: GitHubReviewThread[]}>(`prd-threads:${folderId}:${number}:${features.reviewThreads}`,
    refresh => features.reviewThreads ? invoke('github.pr.threads', {folderId, number, refresh}) : Promise.resolve({items: []}));
  const activity = useQuery<PullRequestActivity>(`activity:${folderId}:${number}:${github}`,
    refresh => github ? invoke('github.pr.activity', {folderId, number, refresh}) : Promise.resolve({events: [], truncated: false}));
  const [timelineOrder, setTimelineOrder] = useState<TimelineOrder>(readTimelineOrder);
  const toasts = usePullRequestToasts();
  const [tab, setTab] = useState<PullRequestDetailTab>(jump?.section === 'files' ? 'code' : 'summary');
  const [checksOpen, setChecksOpen] = useState(jump?.section === 'checks');
  const checksRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!jump) return;
    if (jump.section === 'files') { setTab('code'); return; }
    setTab('summary');
    if (jump.section === 'checks') { setChecksOpen(true); requestAnimationFrame(() => checksRef.current?.scrollIntoView?.({block: 'start'})); }
  }, [jump?.n]);
  const [openReviewRequest, setOpenReviewRequest] = useState(0);
  const [pendingAction, setPendingAction] = useState<PullRequestAction | null>(null);
  const [handoff, setHandoff] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const origin = useStoreSelector(state => props.originChatId ? state.snapshot?.chats.find(chat => chat.id === props.originChatId) : undefined);

  useEffect(() => { if (pr.value) updateLinkedPulls(folderId, pr.value); }, [folderId, pr.value]);
  const pending = !!checks.value?.summary.pending;
  // Running checks refresh every 30s. Settled ones still re-read the PR every 2 minutes, so a new push (new head SHA) is
  // picked up: the checks key follows the head, and Merge sends the head shown. Background reads are GET-only.
  useEffect(() => startActiveInterval(() => void (pending ? checks.reload() : pr.reload()), pending ? 30_000 : 120_000), [pending, checks.reload, pr.reload]);
  // A checks read refreshes the head on the server: when it reports a newer head than the one shown, re-read the PR.
  const checksHead = checks.value?.headSha, prHead = pr.value?.headSha, reloadPrHead = pr.reload;
  useEffect(() => { if (!pinnedHead && checksHead && prHead && checksHead !== prHead) void reloadPrHead(); }, [pinnedHead, checksHead, prHead, reloadPrHead]);
  // A refresh can read the checks before a push is pinned, so they describe the newer head: read the reviewed head's again.
  const reloadPinnedChecks = checks.reload;
  useEffect(() => { if (pinnedHead && checksHead && checksHead !== pinnedHead) void reloadPinnedChecks(); }, [pinnedHead, checksHead, reloadPinnedChecks]);
  const refreshAll = useCallback(async () => {
    setRefreshing(true);
    try { await Promise.all([pr.reload(), checks.reload(), rules.reload(), conversation.reload(), threads.reload(), activity.reload()]); } finally { setRefreshing(false); }
  }, [pr.reload, checks.reload, rules.reload, conversation.reload, threads.reload, activity.reload]);
  // GIT-08: a running repair streams check progress; the panel follows it (new head commit, settled checks).
  const repair = useCiRepair(folderId, number);
  const reloadChecks = checks.reload, reloadPr = pr.reload, shownHead = pr.value?.headSha;
  useEffect(() => {
    if (!repair) return;
    void reloadChecks();
    if (shownHead && repair.headSha && repair.headSha !== shownHead) void reloadPr();
  }, [repair?.headSha, repair?.phase, repair?.checks?.pending, repair?.checks?.failed]);
  const [checksAt, setChecksAt] = useState(0), [repairAt, setRepairAt] = useState(0);
  useEffect(() => { if (checks.value) setChecksAt(Date.now()); }, [checks.value]);
  useEffect(() => { if (repair?.checks) setRepairAt(Date.now()); }, [repair?.id, repair?.headSha, repair?.phase, repair?.checks?.passed, repair?.checks?.failed, repair?.checks?.pending, repair?.checks?.skipped]);

  // The condensing header: it folds once the content has scrolled past the fold (plus 32px), and unfolds at the top.
  const [condensedByTab, setCondensedByTab] = useState<Partial<Record<PullRequestDetailTab, boolean>>>({});
  const condensed = condensedByTab[tab] ?? false;
  const scroller = useRef<HTMLDivElement | null>(null);
  const foldRef = useRef<HTMLDivElement | null>(null);
  const condensedRowRef = useRef<HTMLDivElement | null>(null);
  const compensation = useRef<{tab: PullRequestDetailTab; target: number} | null>(null);
  useLayoutEffect(() => {
    const pendingScroll = compensation.current;
    compensation.current = null;
    if (!pendingScroll || !condensed || pendingScroll.tab !== tab || !scroller.current) return;
    scroller.current.scrollTop = Math.max(0, pendingScroll.target);
  }, [condensed, tab]);
  const onScroll = () => {
    const node = scroller.current; if (!node) return;
    const top = node.scrollTop;
    const previous = condensedByTab[tab] ?? false;
    // A condensed header only unfolds at the top, so measuring the fold can wait until there.
    if (previous && top >= 4) return;
    const foldHeight = foldRef.current?.scrollHeight ?? 0;
    let next = previous;
    if (previous) { if (foldHeight > 0) next = false; }
    else if (foldHeight > 0 && top > foldHeight + 32) {
      compensation.current = {tab, target: top - (foldHeight - (condensedRowRef.current?.scrollHeight ?? 0))};
      next = true;
    }
    if (next !== previous) setCondensedByTab(current => ({...current, [tab]: next}));
  };

  const [methodChoice, setMethodChoice] = useState<GitHubMergeMethod | null>(null);
  const viewerLogin = repo.value?.viewerLogin;
  const approvedByViewer = useMemo(() => {
    if (!viewerLogin) return false;
    const mine = (conversation.value?.reviews ?? []).filter(review => review.author.toLowerCase() === viewerLogin.toLowerCase() && review.state !== 'COMMENTED');
    return mine.at(-1)?.state === 'APPROVED';
  }, [conversation.value, viewerLogin]);

  if (!pr.value || !pinned) {
    return <div className="pr-view prd" data-context={context}>{pr.error
      ? <ResourceState kind="error" message={pr.error} onRetry={() => void pr.reload()}>{props.expectedUrl && <button type="button" onClick={() => openBrowserTab(props.expectedUrl!)}>Open on {terms.label}</button>}</ResourceState>
      : <ResourceState kind="loading" label={`Loading ${terms.noun}`} rows={5}/>}</div>;
  }
  if (props.expectedUrl && pr.value.url && pr.value.url.toLowerCase() !== props.expectedUrl.toLowerCase()) {
    return <div className="pr-view prd" data-context={context}><ResourceState kind="error" message="This folder now points to another repository.">
      <button type="button" onClick={() => openBrowserTab(props.expectedUrl!)}>Open original link</button>
    </ResourceState></div>;
  }

  const {shown, newHead} = pinned;
  const staleHead = !!newHead;
  const pullRequestKey = `${folderId}:${number}`;
  const repository = repo.value?.nameWithOwner ?? (shown.url.match(/github\.com\/([^/]+\/[^/]+)\//)?.[1] ?? terms.label);
  const permissions = shown.viewerPermissions ?? {merge: repo.value?.viewerCanPush !== false, write: repo.value?.viewerCanPush !== false, triage: repo.value?.viewerCanPush !== false};
  const own = viewerIsAuthor(shown, viewerLogin);
  const allowedMergeMethods = shown.capabilities?.mergeMethods ?? repo.value?.mergeMethods ?? ['merge', 'squash', 'rebase'];
  const selectedMergeMethod = resolvePullRequestMergeMethod(allowedMergeMethods, methodChoice, undefined, rememberedMethod(repository));
  const selectMergeMethod = (method: GitHubMergeMethod) => { setMethodChoice(method); rememberMethod(repository, method); };
  const mergeability = pullRequestMergeability(shown);
  // The newest check results: the polled read, or a CI repair's own reading when it is newer (#1317). Pinned to the
  // reviewed head while new commits wait, so the status describes the commits on screen.
  const polledFresh = checks.value && (pinnedHead ? checks.value.headSha === pinnedHead : checksHead === prHead) ? checks.value : undefined;
  const latest = pinnedHead ? (polledFresh ? {summary: polledFresh.summary, fromRepair: false} : undefined)
    : latestChecks(polledFresh && {summary: polledFresh.summary, headSha: polledFresh.headSha, at: checksAt},
      repair && {...(repair.checks ? {checks: repair.checks} : {}), headSha: repair.headSha, replaced: repair.attempts.map(attempt => attempt.headBefore), at: repairAt});
  const checksState = latest?.fromRepair ? checksStateFromSummary(latest.summary) : polledFresh ? pullRequestChecksState(polledFresh.items) : null;
  const checksSummary = latest?.fromRepair ? summarizeCheckCounts(latest.summary) : polledFresh ? summarizePullRequestChecks(polledFresh.items) : undefined;
  const canMerge = permissions.merge;
  const canMarkReady = features.markReady && (permissions.write || own);
  const canEnableAutoMerge = github && shown.capabilities?.autoMerge === true && permissions.merge;
  const autoMergeEnabled = shown.autoMerge === undefined ? undefined : shown.autoMerge !== null;
  const primaryAction = resolvePullRequestPrimaryControl({
    state: shown.state, isDraft: shown.draft, mergeability, checksState, autoMergeEnabled,
    hasMergeMethod: allowedMergeMethods.length > 0, canMerge, canMarkReady, canEnableAutoMerge,
  });
  const mergeBlockedReason = resolveMergeBlockedReason({primaryAction, staleHead, unresolvedThreadsBlockMerge: rules.value?.unresolvedThreadsBlockMerge === true});
  const armedAutoMergeLabel = `Auto-merge (${(shown.autoMerge ? PULL_REQUEST_MERGE_METHOD_LABELS[shown.autoMerge.method] : PULL_REQUEST_MERGE_METHOD_LABELS[selectedMergeMethod]).toLowerCase()})`;
  const updateMethods: GitHubUpdateMethod[] = github && shown.state === 'open' && (permissions.write || own) && mergeability !== 'conflicting' ? ['merge', 'rebase'] : [];
  const failureLabels = actionFailureLabels(terms), successLabels = actionSuccessLabels(terms);

  const perform: PerformPullRequestAction = async (action, options) => {
    if (pendingAction) return false;
    setPendingAction(action);
    try {
      const at = {folderId, number};
      switch (action) {
        case 'merge': await invoke('github.pr.merge', {...at, method: selectedMergeMethod, expectedHeadSha: shown.headSha}); break;
        case 'ready': await invoke('github.pr.ready', at); break;
        case 'draft': await invoke('github.pr.convertToDraft', at); break;
        case 'close': await invoke('github.pr.update', {...at, state: 'closed'}); break;
        case 'reopen': await invoke('github.pr.update', {...at, state: 'open'}); break;
        case 'update-branch': await invoke('github.pr.updateBranch', {...at, method: options?.method === 'rebase' ? 'rebase' : 'merge', expectedHeadSha: shown.headSha}); break;
        case 'enable-auto-merge': await invoke('github.pr.autoMerge', {...at, enable: true, method: selectedMergeMethod, expectedHeadSha: shown.headSha}); break;
        case 'disable-auto-merge': await invoke('github.pr.autoMerge', {...at, enable: false}); break;
        case 'delete-branch': await invoke('github.pr.deleteBranch', at); break;
      }
      notifySuccess(successLabels[action]);
      void refreshAll();
      return true;
    } catch (cause) {
      toasts.fail(failureLabels[action], readableFailure(cleanIpcError(cause), ACTION_FAILURE_HINTS[action]));
      return false;
    } finally { setPendingAction(null); }
  };

  const checkout = async (mode: 'worktree' | 'local', then?: (folder: string) => void) => {
    setHandoff(then ? 'conflicts' : `checkout-${mode}`);
    try {
      const result = await invoke('github.pr.checkout', {folderId, number, mode});
      if (then) then(result.folderId);
      else if (mode === 'local') notifySuccess(`Checked out ${result.branch} here`);
      else notifySuccess('Checkout ready', {label: 'Open a chat there', run: () => void createChat(result.folderId)});
    } catch (cause) {
      toasts.fail(`Could not check out this ${terms.noun}`, readableFailure(cleanIpcError(cause), 'Check that the branch still exists and is not checked out elsewhere, then try again.'));
    } finally { setHandoff(null); }
  };
  const resolveConflicts = () => void checkout('worktree', target => void createChat(target, undefined, {
    draft: `Merge ${shown.baseRef} into ${shown.headRef} for ${terms.noun} ${shown.url} and resolve the conflicts. Keep both sides’ intent, run the tests, then push.`,
  }));
  const startChat = (kind: 'ask' | 'explain' | 'findings') => {
    setHandoff(kind);
    const failing = (polledFresh?.items ?? []).filter(check => check.status === 'completed' && !['success', 'skipped', 'neutral', 'stale'].includes(check.conclusion ?? '')).map(check => check.name);
    const draft = kind === 'ask' ? `About ${terms.noun} ${shown.url} (“${shown.title}”): `
      : kind === 'explain' ? `Explain ${terms.noun} ${shown.url} (“${shown.title}”): walk me through the diff and tell me what to read closely.`
      : `Fix the findings on ${terms.noun} ${shown.url}${failing.length ? `: failing checks ${failing.join(', ')}` : ''}${rules.value?.unresolvedThreads ? `${failing.length ? ';' : ':'} ${rules.value.unresolvedThreads} unresolved review conversation${rules.value.unresolvedThreads === 1 ? '' : 's'}` : ''}.`;
    void createChat(folderId, undefined, {draft}).finally(() => setHandoff(null));
  };
  const canFixFindings = checksState === 'failing' || (rules.value?.unresolvedThreads ?? 0) > 0;
  const copyReference = (value: string, what: 'link' | 'number') => {
    void invoke('clipboard.write', {text: value}).then(() => notifySuccess(what === 'link' ? 'Link copied' : `${terms.short} number copied`),
      () => toasts.fail(`Failed to copy ${terms.short} ${what}`, 'The clipboard is not available right now.'));
  };
  const onShortcut = (event: React.KeyboardEvent) => {
    if (!(event.shiftKey && (isMac() ? event.metaKey : event.ctrlKey)) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key === 'c') { event.preventDefault(); event.stopPropagation(); copyReference(shown.url, 'link'); }
    else if (key === 'k') { event.preventDefault(); event.stopPropagation(); copyReference(`${terms.sigil}${shown.number}`, 'number'); }
  };
  const mod = isMac() ? '⌘⇧' : 'Ctrl+Shift+';
  const base = (inCondensed: boolean) => <PullRequestBaseBranch key={inCondensed ? 'c' : 'b'} baseBranch={shown.baseRef} behindBy={shown.state === 'open' ? shown.behindBy : null}
    methods={updateMethods} pending={pendingAction !== null} onUpdate={method => void perform('update-branch', {method})}/>;
  const open = shown.state === 'open';
  const showsReview = open && features.reviews;
  const approve = open && features.reviews && !own && viewerLogin !== undefined
    ? <PullRequestApproveAction folderId={folderId} number={number} pullRequestKey={pullRequestKey} headSha={shown.headSha} approved={approvedByViewer}
      emphasized={primaryAction !== 'merge' && primaryAction !== 'enable-auto-merge'} onApproved={() => void conversation.reload()} onFailure={toasts.fail}/>
    : null;
  const checkoutCommand = pullRequestCheckoutCommand(terms.kind, shown.number);
  // The chats linking here (chip) and Link to chat (palette); GitHub links only.
  const linkTarget = parseChatLinkUrl(shown.url);
  const reviewers = reviewerEntries(shown, conversation.value);

  return <div className="pr-view prd" data-context={context} data-condensed={condensed || undefined} onKeyDown={onShortcut}>
    {(context === 'page' || props.onClose || props.onMaximize) && <div className="prd-chrome">
      <span className="prd-chrome-tab"><PrStateIcon state={shown.state} draft={shown.draft} size={13}/>{terms.sigil}{shown.number}</span>
      <span className="prd-chrome-tools">
        {props.onMaximize && <Tip label={props.maximized ? 'Restore panel' : 'Maximize panel'}><button type="button" className="prd-icon-button" aria-label={props.maximized ? 'Restore panel' : 'Maximize panel'} onClick={props.onMaximize}>{props.maximized ? <Minimize2 size={14}/> : <Maximize2 size={14}/>}</button></Tip>}
        {props.onClose && <Tip label={`Close ${terms.noun}`}><button type="button" className="prd-icon-button" aria-label={`Close ${terms.noun}`} onClick={props.onClose}><X size={15}/></button></Tip>}
      </span>
    </div>}
    <header className="prd-header">
      <div className="prd-topline">
        <PullRequestDetailCrumbs pr={shown} repository={repository} repositoryUrl={repo.value?.url} condensed={condensed} terms={terms}/>
        <div className="prd-controls">
          {linkTarget && <><LinkedChatsChip target={linkTarget}/><LinkToChatButton target={linkTarget} className="prd-icon-button"/></>}
          {showsReview && <Tip label={own ? 'Leave a comment' : 'Review'}><button type="button" className="prd-button is-ghost" onClick={() => setOpenReviewRequest(value => value + 1)}>
            <MessageSquare size={14} aria-hidden="true"/><span className="prd-button-text">Review</span>
          </button></Tip>}
          {approve}
          <PullRequestPrimaryAction pullRequestKey={pullRequestKey} primaryAction={primaryAction} mergeBlockedReason={mergeBlockedReason}
            armedCaution={checksCaution(latest?.summary)} autoMergeArmed={autoMergeEnabled === true} armedAutoMergeLabel={armedAutoMergeLabel}
            selectedMergeMethodLabel={PULL_REQUEST_MERGE_METHOD_LABELS[selectedMergeMethod]} state={shown.state} pendingAction={pendingAction} perform={perform}
            resolveConflicts={<PullRequestResolveConflictsButton handoff={handoff} unavailable={!github} onResolve={resolveConflicts}/>}/>
          {github && <PullRequestCheckoutMenu handoff={handoff} canCheckout={shown.state !== 'merged' || shown.headRepo !== null} onCheckout={mode => void checkout(mode)} terms={terms}/>}
          <PullRequestActionsMenu pullRequestKey={pullRequestKey} pr={shown} terms={terms} refreshing={refreshing || pr.loading} refreshFromHost={() => void refreshAll()}
            handoff={handoff} askAboutPullRequest={() => startChat('ask')} explainPullRequest={() => startChat('explain')} canFixFindings={canFixFindings} startFixFindings={() => startChat('findings')}
            can={{
              draftToggle: github && canMarkReady,
              closeReopen: permissions.write || own,
              mergeMethods: canMerge,
              autoMerge: canEnableAutoMerge,
              deleteBranch: github && permissions.write && shown.capabilities?.deleteBranch === true && shown.headRepo !== null,
            }}
            autoMergeArmed={autoMergeEnabled === true} allowedMergeMethods={allowedMergeMethods} selectedMergeMethod={selectedMergeMethod} onSelectMergeMethod={selectMergeMethod}
            pendingAction={pendingAction} perform={perform} confirmDeleteBranch={() => setConfirmDelete(true)}
            openOnHostText={`Open on ${terms.label}`} onOpenOnHost={() => openBrowserTab(shown.url)} copyReference={copyReference}
            shortcutLabels={{copyLink: `${mod}C`, copyNumber: `${mod}K`}}/>
        </div>
      </div>
      <div className="prd-fold" data-open={condensed}>
        <div ref={condensedRowRef} className="prd-fold-inner" inert={!condensed}><PullRequestCondensedLine pr={shown} base={base(true)}/></div>
      </div>
      <div className="prd-fold" data-open={!condensed}>
        <div ref={foldRef} className="prd-fold-inner" inert={condensed}>
          <PullRequestDetailHeaderBody pr={shown} terms={terms} checkoutCommand={checkoutCommand} base={base(false)}
            title={<PullRequestTitleEditor folderId={folderId} pr={shown} canEdit={github && (permissions.write || own)} terms={terms}
              onSaved={() => void pr.reload()} onFailure={toasts.fail}/>}/>
        </div>
      </div>
      {pr.error && <p className="pr-error prd-inline-error" role="alert">{pr.error}</p>}
      {newHead && <div className="prd-alert" role="status" data-testid="pr-new-commits">
        <TriangleAlert size={14} aria-hidden="true"/>
        <span>New commits were pushed. A merge or review still applies to <code>{shown.headSha.slice(0, 7)}</code>.</span>
        <button type="button" className="prd-button is-outline is-small" onClick={() => setReviewed(pr.value)}>Load new commits</button>
      </div>}
      <nav className="prd-tabbar" aria-label={`${terms.Noun} tabs`}>
        <div className="prd-segmented" role="tablist" aria-label={`${terms.Noun} sections`}>
          {TABS.map(item => <button key={item.value} type="button" role="tab" aria-selected={tab === item.value} className="pr-section-tab" data-tab={item.value} onClick={() => setTab(item.value)}>{item.label}</button>)}
        </div>
        <span className="prd-tabbar-end">
          {tab === 'timeline' && <TimelineOrderToggle order={timelineOrder} onChange={order => { setTimelineOrder(order); saveTimelineOrder(order); }}/>}
          {checks.error && !polledFresh ? <span className="prd-dim">Checks unavailable</span>
            : <PullRequestChecksPopover checksState={checksState} checks={polledFresh?.items} stale={latest?.fromRepair === true}
              {...(checksSummary ? {summary: checksSummary} : {})}
              onShowAll={() => { setTab('summary'); setChecksOpen(true); requestAnimationFrame(() => checksRef.current?.scrollIntoView?.({block: 'start'})); }}/>}
        </span>
      </nav>
    </header>
    <div className="prd-scroller" ref={scroller} onScroll={onScroll} role="tabpanel" data-tab={tab}>
      {tab === 'summary' && <div className="prd-summary">
        {open && (!features.reviews || !features.markReady) && <p className="pr-muted prd-note" role="note">Reviews, reviewer requests{shown.draft ? ', marking ready' : ''} and line comments are GitHub-only here for now. <button type="button" className="prd-link" onClick={() => openBrowserTab(shown.url)}>Open on {terms.label}</button></p>}
        <dl className="prd-rows">
          {origin && <div className="prd-row"><dt><MessageSquare size={14} aria-hidden="true"/>Chat</dt><dd><button type="button" className="prd-link" onClick={() => void selectChat(origin.id)}>{origin.title}</button></dd></div>}
          <div className="prd-row"><dt><Users size={14} aria-hidden="true"/>Reviewers</dt><dd>
            {reviewers.length ? reviewers.map(entry => <span key={entry.login} className="prd-reviewer">{entry.login}{entry.state ? <ReviewStatePill state={entry.state}/> : <span className="prd-dim">requested</span>}</span>) : <span className="prd-dim">None</span>}
            {open && features.reviewers && github && <PullRequestReviewerPicker folderId={folderId} number={number} author={shown.author}
              requested={[...shown.requestedReviewers, ...(shown.requestedTeams ?? [])]} allowed={permissions.triage}
              onChanged={() => void Promise.all([pr.reload(), activity.reload()])} onFailure={toasts.fail}/>}
          </dd></div>
          <div className="prd-row"><dt><Tag size={14} aria-hidden="true"/>Labels</dt><dd>
            {shown.labels?.length ? shown.labels.map(label => <span key={label} className="prd-label">{label}</span>) : <span className="prd-dim">{shown.labels ? 'None' : 'Labels aren’t reported here'}</span>}
            {github && shown.labels && <PullRequestLabelPicker folderId={folderId} number={number} labels={shown.labels} allowed={permissions.triage}
              onChanged={() => void Promise.all([pr.reload(), activity.reload()])} onFailure={toasts.fail}/>}
          </dd></div>
        </dl>
        <PullRequestDescription folderId={folderId} pr={shown} canEdit={github && (permissions.write || own)} onSaved={() => void pr.reload()} onFailure={toasts.fail}/>
        <section className="prd-section" ref={checksRef} data-section="checks">
          <button type="button" className="prd-section-head" aria-expanded={checksOpen} onClick={() => setChecksOpen(value => !value)}>
            Checks{checksSummary ? <span className="prd-dim">· {checksSummary}</span> : null}{checksOpen ? <ChevronDown size={13} aria-hidden="true"/> : <ChevronRight size={13} aria-hidden="true"/>}
          </button>
          {checksOpen && <ChecksSection checks={checks} folderId={folderId} pr={shown}/>}
        </section>
        <section className="prd-section" data-section="comments">
          <h2 className="prd-section-head is-static">Comments{conversation.value ? ` (${conversation.value.comments.length + conversation.value.reviews.filter(review => review.body.trim() || review.state !== 'COMMENTED').length})` : ' (…)'}</h2>
          <ConversationSection folderId={folderId} pr={shown} data={conversation} showBody={false} showReply={false}/>
        </section>
      </div>}
      {tab === 'timeline' && <div className="prd-timeline"><PullRequestTimeline folderId={folderId} pr={shown} conversation={conversation} threads={threads} activity={activity}
        order={timelineOrder} terms={terms} onThreadsChanged={() => void Promise.all([threads.reload(), rules.reload()])}/></div>}
      {tab === 'code' && <div className="prd-code"><PullRequestCodeTab key={shown.headSha} folderId={folderId} pr={shown} terms={terms} github={github} threadsSupported={features.reviewThreads}
        own={own} {...(newHead ? {newHead} : {})} onLoadNewCommits={() => setReviewed(pr.value)} onReviewed={() => void refreshAll()} onFailure={toasts.fail}/></div>}
    </div>
    <PullRequestComposer key={pullRequestKey} folderId={folderId} number={number} headSha={shown.headSha} newHead={newHead} own={own} reviews={open && features.reviews}
      terms={terms} openReviewRequest={openReviewRequest} onCommented={() => void Promise.all([conversation.reload(), activity.reload()])}
      onReviewSubmitted={() => void refreshAll()} onFailure={toasts.fail}/>
    <PullRequestToasts toasts={toasts.toasts} onDismiss={toasts.dismiss}/>
    <ConfirmSheet open={confirmDelete} busy={pendingAction === 'delete-branch'} title={`Delete branch ${shown.headRef}?`}
      description={`This deletes ${shown.headRef} from ${shown.headRepo ?? repository}. Local branches and worktrees are not changed.`}
      onCancel={() => setConfirmDelete(false)}
      actions={[{label: 'Cancel', run: () => setConfirmDelete(false)}, {label: 'Delete branch', primary: true, run: () => { void perform('delete-branch').finally(() => setConfirmDelete(false)); }}]}/>
  </div>;
}

/** Requested reviewers (pending) and everyone who has reviewed, with their latest verdict. */
function reviewerEntries(pr: GitHubPullRequest, conversation: GitHubConversation | undefined): {login: string; state?: string}[] {
  const latest = new Map<string, string>();
  for (const review of conversation?.reviews ?? []) if (review.state !== 'COMMENTED' || !latest.has(review.author)) latest.set(review.author, review.state);
  const entries: {login: string; state?: string}[] = [...latest].filter(([login]) => login.toLowerCase() !== pr.author.toLowerCase()).map(([login, state]) => ({login, state}));
  for (const login of [...pr.requestedReviewers, ...(pr.requestedTeams ?? [])]) if (!latest.has(login)) entries.push({login});
  return entries;
}

/** The description, collapsible, with Edit where the viewer may rename the pull request. A failed save keeps the draft. */
function PullRequestDescription({folderId, pr, canEdit, onSaved, onFailure}: {
  folderId: string; pr: GitHubPullRequest; canEdit: boolean; onSaved: () => void; onFailure: (title: string, detail: string) => void;
}): React.ReactElement {
  const [open, setOpen] = useState(true);
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    if (draft === null || saving) return;
    setSaving(true);
    try { await invoke('github.pr.update', {folderId, number: pr.number, body: draft}); setDraft(null); onSaved(); }
    catch (cause) { onFailure('Could not save the description', cleanIpcError(cause) || 'The host refused it.'); }
    finally { setSaving(false); }
  };
  return <section className="prd-section" data-section="description">
    <div className="prd-section-bar">
      <button type="button" className="prd-section-head" aria-expanded={open} onClick={() => setOpen(value => !value)}>Description{open ? <ChevronDown size={13} aria-hidden="true"/> : <ChevronRight size={13} aria-hidden="true"/>}</button>
      {canEdit && draft === null && <Tip label="Edit description"><button type="button" className="prd-icon-button is-small" aria-label="Edit description" onClick={() => { setOpen(true); setDraft(pr.body); }}><Pencil size={12} aria-hidden="true"/></button></Tip>}
    </div>
    {open && (draft === null ? <Markdown text={pr.body}/> : <div className="prd-description-edit">
      <textarea value={draft} rows={8} aria-label="Description" disabled={saving} onChange={event => setDraft(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void save(); } }}/>
      <div className="pr-form-actions">
        <button type="button" className="prd-button is-ghost is-small" disabled={saving} onClick={() => setDraft(null)}>Cancel</button>
        <button type="button" className="prd-button is-outline is-small" disabled={saving} onClick={() => void save()}>{saving ? 'Saving…' : 'Save'}</button>
      </div>
    </div>)}
  </section>;
}

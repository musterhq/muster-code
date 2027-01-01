import React, {useCallback, useEffect, useRef, useState} from 'react';
import {GitCommitHorizontal, GitCompare, GitPullRequestCreate} from 'lucide-react';
import type {GitPullRequest} from '../../shared/protocol';
import type {GitHubChecks} from '../../shared/domains/github-protocol';
import {ciRepairActive, type CiRepair} from '../../shared/domains/ci-protocol';
import {invoke} from '../bridge';
import {forgeTerms} from '../../shared/forge';
import {branchPullRequest} from '../branchPullRequest';
import {openGitTab, setGitView, type GitView, type WorkspaceTab} from '../store';
import {useStoreSelector} from '../useStore';
import {checksTone} from '../gitStatus';
import {LazyBoundary, LazyGitHistoryTab, LazyPullRequestTab} from '../lazyScreens';
import {PullRequestLog} from './PullRequestLog';
import {ChangesView, NotARepository} from './ChangesView';
import {GitConflictBanner} from './ConflictTab';
import {CiRepairControls, useCiRepair} from './CiRepair';
import {CheckStateIcon} from './GitStatus';
import {ciBannerTitle, latestChecks} from '../pullRequestReview';
import {useGitRepository} from './GitActions';
import {GitRefChip, GitSync, PrStateIcon} from './GitStatus';
import {Tip} from './Tooltip';
import './git-tab.css';
import {startActiveInterval} from '../windowActivity';

type PrSection = 'conversation' | 'checks' | 'files';

/** The folder's open PRs (gh); `undefined` until read, empty when GitHub isn't available. */
function usePullRequests(folderId: string, branch: string | undefined): GitPullRequest[] | undefined {
  const [prs, setPrs] = useState<GitPullRequest[]>();
  useEffect(() => {
    let live = true;
    invoke('git.pullRequests', {folderId}).then(value => { if (live) setPrs(value?.available ? value.items.filter(pr => /^open$/i.test(pr.state)) : []); }, () => { if (live) setPrs([]); });
    return () => { live = false; };
  }, [folderId, branch]);
  return prs;
}

/** The PR's checks, re-read every 30s while any run and every 2 minutes otherwise, and at once when `nudge` changes.
 *  `at` is when the read reached the window. */
function useChecks(folderId: string, number: number | undefined, nudge: string): {checks?: GitHubChecks; at: number} {
  const [state, setState] = useState<{checks?: GitHubChecks; at: number}>({at: 0});
  const loader = useRef<(refresh: boolean) => Promise<void>>(undefined);
  useEffect(() => {
    setState({at: 0});
    loader.current = undefined;
    if (!number) return;
    let live = true, pending = false, ticks = 0;
    const load = (refresh: boolean) => invoke('github.pr.checks', {folderId, number, refresh}).then(value => { if (live && value) { setState({checks: value, at: Date.now()}); pending = !!value.summary?.pending; } }, () => undefined);
    loader.current = load;
    void load(false);
    const stop = startActiveInterval(() => { ticks++; if (pending || ticks % 4 === 0) void load(true); }, 30_000);
    return () => { live = false; stop(); };
  }, [folderId, number]);
  useEffect(() => { if (nudge) void loader.current?.(true); }, [nudge]);
  return state;
}

/** #1317: the PR's CI repair, with when its latest reading reached the window. */
function useRepairReading(folderId: string, number: number | undefined): {repair?: CiRepair; at: number} {
  const repair = useCiRepair(folderId, number ?? 0);
  const [at, setAt] = useState(0);
  const checks = repair?.checks;
  useEffect(() => { if (checks) setAt(Date.now()); }, [repair?.id, repair?.headSha, repair?.phase, checks?.passed, checks?.failed, checks?.pending, checks?.skipped]);
  return {repair: number ? repair : undefined, at};
}

/** "CI failing on #7 → Fix": the repair task starts here; View checks opens the PR on its Checks section. Title, colour and
 *  failing names follow the newest results (#1317): once a repair fixes CI the banner says so instead of the old failure. */
function CiBanner({folderId, number, summary, checks, chatId, onViewChecks, sigil = '#'}: {folderId: string; number: number; summary: GitHubChecks['summary']; checks?: GitHubChecks; chatId?: string; onViewChecks: () => void; sigil?: string}): React.ReactElement {
  const tone = checksTone(summary) ?? 'skipped';
  const names = tone === 'failure' && checks && checks.summary.failed === summary.failed ? checks.items.filter(check => check.status === 'completed' && !['success', 'skipped', 'neutral', 'stale'].includes(check.conclusion ?? '')).map(check => check.name) : [];
  const title = ciBannerTitle(summary, `${sigil}${number}`);
  return <section className={`git-banner ci-state is-${tone}`} data-testid="ci-banner" data-check={tone} aria-label={title}>
    <header>
      <CheckStateIcon tone={tone} size={14}/>
      <span className="git-banner-title">{title}</span>
      {names.length > 0 && <span className="git-banner-detail" title={names.join('\n')}>{names.slice(0, 2).join(', ')}{names.length > 2 ? ` +${names.length - 2}` : ''}</span>}
      <button type="button" className="git-banner-link" onClick={onViewChecks}>View checks</button>
    </header>
    <CiRepairControls folderId={folderId} number={number} failing={summary.failed} chatId={chatId} compact/>
  </section>;
}

const VIEW_LABEL: Record<GitView, string> = {changes: 'Changes', review: 'Review', pullLog:'Pull requests', history: 'History', pullRequest: 'Pull request'};

/**
 * The one Git surface per folder, in the right pane: a compact segmented header (Changes · History ·
 * Pull request), the checked-out branch with ahead/behind, and contextual banners (a merge/rebase in
 * progress → Resolve; failing CI → Fix). Compare lives inside History; conflicts open from the banner.
 */
export function GitTab({tab}: {tab: WorkspaceTab}): React.ReactElement {
  const folderId = tab.folderId!;
  const folderName = useStoreSelector(state => state.snapshot?.folders.find(folder => folder.id === folderId)?.name) ?? 'Repository';
  const changeCount = useStoreSelector(state => state.gitChanges[folderId]?.value?.length);
  const chatId = useStoreSelector(state => state.snapshot?.chats.find(chat => chat.id === state.activeChatId && chat.folderId === folderId)?.id);
  const view: GitView = tab.gitView ?? (tab.kind === 'history' ? 'history' : tab.kind === 'pullRequest' ? 'pullRequest' : 'changes');
  const repo = useGitRepository(folderId);
  const status = repo.status;
  const prs = usePullRequests(folderId, status?.branch);
  const branchPr = status && prs ? branchPullRequest(prs, status) : undefined;
  /** #329: GitLab labels it Merge request / MR / `!5`. */
  const terms = forgeTerms(status?.forge);
  // An explicit PR (summary card, side chat) wins; otherwise the checked-out branch's open PR; otherwise the create form.
  const prNumber = tab.prNumber ?? branchPr?.number;
  const shownPr = prs?.find(pr => pr.number === prNumber);
  const creating = view === 'pullRequest' && !prNumber;
  const showPr = creating || !!prNumber;
  const {repair, at: repairAt} = useRepairReading(folderId, prNumber);
  // A repair's progress (new head, settled checks) re-reads the checks, so the banner and dot never trail it.
  const {checks, at: checksAt} = useChecks(folderId, prNumber, repair ? `${repair.id}:${repair.headSha}:${repair.phase}:${repair.checks?.failed}:${repair.checks?.pending}` : '');
  const latest = latestChecks(checks && {summary: checks.summary, headSha: checks.headSha, at: checksAt},
    repair && {...(repair.checks ? {checks: repair.checks} : {}), headSha: repair.headSha, replaced: repair.attempts.map(attempt => attempt.headBefore), at: repairAt})?.summary;
  const tone = checksTone(latest);
  // The banner is up while CI fails or a repair runs; a repair that finished while this tab was open stays to show how it ended.
  const [followed, setFollowed] = useState<string>();
  useEffect(() => { if (repair && ciRepairActive(repair)) setFollowed(repair.id); }, [repair?.id, repair?.phase]);
  const showBanner = !!latest && (tone === 'failure' || (!!repair && (ciRepairActive(repair) || repair.id === followed)));
  const [prSection, setPrSection] = useState<{section: PrSection; n: number}>();
  const go = useCallback((next: GitView) => { if (tab.kind === 'git') setGitView(tab.id, next); else openGitTab(folderId, folderName, next, next === 'pullRequest' && tab.prNumber ? {prNumber: tab.prNumber} : {}); }, [tab.id, tab.kind, tab.prNumber, folderId, folderName]);
  if (repo.notRepo) return <div className="git-tab" data-testid="git-tab"><NotARepository what="Changes, history and pull requests appear"/></div>;
  const branch = status ? (status.detached ? 'Detached HEAD' : status.branch || 'No branch') : undefined;
  const canCreate = !!(status?.remoteUrl || status?.forgeUrl) && !status.detached && !showPr;
  const segments: GitView[] = ['changes', 'history', ...(showPr ? ['pullRequest' as const] : [])];
  const current = view==='pullLog' ? 'pullLog' : segments.includes(view) ? view : 'changes';
  const onKey = (event: React.KeyboardEvent) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const index = segments.indexOf(current);
    const next = segments[(index + (event.key === 'ArrowRight' ? 1 : segments.length - 1)) % segments.length];
    go(next);
    requestAnimationFrame(() => document.getElementById(`git-segment-${folderId}-${next}`)?.focus());
  };
  return <div className="git-tab" data-testid="git-tab" data-view={current}>
    <header className="git-tab-head">
      <div className="git-segments" role="tablist" aria-label="Git views" onKeyDown={onKey}>
        {segments.map(id => <button key={id} type="button" role="tab" id={`git-segment-${folderId}-${id}`} aria-selected={current === id} tabIndex={current === id || (current==='pullLog' && id==='changes') ? 0 : -1} className="git-segment" data-view={id} onClick={() => go(id)}>
          {id === 'changes' ? <GitCompare size={13} aria-hidden="true"/> : id === 'history' ? <GitCommitHorizontal size={13} aria-hidden="true"/> : creating ? <GitPullRequestCreate size={13} aria-hidden="true"/> : <PrStateIcon state={shownPr?.state ?? 'open'} draft={shownPr?.isDraft} size={13}/>}
          <span>{id === 'pullRequest' ? (creating ? `New ${terms.noun}` : <>{terms.Noun} <span className="git-segment-num">{terms.sigil}{prNumber}</span></>) : VIEW_LABEL[id]}</span>
          {id === 'changes' && !!changeCount && <span className="git-segment-count">{changeCount}</span>}
          {id === 'pullRequest' && latest && tone && <span className={`git-dot ci-state is-${tone}`} data-check={tone} title={`Checks: ${latest.passed} passed, ${latest.failed} failing, ${latest.pending} running`}/>}
        </button>)}
      </div>
      <button type="button" className="git-head-action" aria-label="Pull requests" aria-pressed={current==='pullLog'} onClick={()=>go(current==='pullLog'?'changes':'pullLog')}>Pull requests</button>
      <span className="git-tab-spacer"/>
      {canCreate && <Tip label={`Open a ${terms.noun} for ${status!.branch}`}><button type="button" className="git-head-action" onClick={() => go('pullRequest')}><GitPullRequestCreate size={13} aria-hidden="true"/><span>Create {terms.short}</span></button></Tip>}
      {branch && <Tip label={status?.upstream ? `${branch} tracks ${status.upstream}${status.upstreamGone ? ' (deleted on the remote)' : ''}` : status?.detached ? 'No branch is checked out' : `${branch} is not published to a remote yet`}>
        <span className="git-tab-branch"><GitRefChip name={branch} kind={status?.detached ? 'head' : 'current'}/><GitSync ahead={status?.ahead} behind={status?.behind}/></span>
      </Tip>}
    </header>
    <div className="git-banners">
      <GitConflictBanner folderId={folderId}/>
      {showBanner && prNumber && <CiBanner folderId={folderId} number={prNumber} summary={latest!} checks={checks} chatId={chatId} sigil={terms.sigil} onViewChecks={() => { setPrSection(value => ({section: 'checks', n: (value?.n ?? 0) + 1})); go('pullRequest'); }}/>}
    </div>
    <div className="git-tab-body" role={current==='pullLog'?'region':'tabpanel'} aria-label={current==='pullLog'?'Repository pull requests':undefined} aria-labelledby={current==='pullLog'?undefined:`git-segment-${folderId}-${current}`}>
      {current === 'pullLog' && <PullRequestLog key={folderId} folderId={folderId}/>}
      {current === 'changes' && <ChangesView folderId={folderId} repo={repo} reviewing={view==='review'} onReview={active=>go(active?'review':'changes')}/>}
      {current === 'history' && <LazyBoundary label="history"><LazyGitHistoryTab tab={tab} embedded/></LazyBoundary>}
      {current === 'pullRequest' && <LazyBoundary label="pull request"><LazyPullRequestTab tab={{...tab, prNumber}} section={prSection}/></LazyBoundary>}
    </div>
  </div>;
}

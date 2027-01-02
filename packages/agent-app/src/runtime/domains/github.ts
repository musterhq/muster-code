import {promises as fs} from 'node:fs';
import type {Folder} from '../../shared/protocol.ts';
import {getIssueSummary, pullRequestLog, repoAuthors, repoLabels} from '../github.ts';
import {searchAcrossForges} from '../pull-request-search.ts';
import {searchIssuesAcrossForges} from '../issue-search.ts';
import {unsupportedIssues} from '../forge/common.ts';
import type {PullRequestActor, PullRequestLabel} from '../../shared/domains/github-protocol.ts';
import {forgeFor} from '../forge/index.ts';
import {unsupported} from '../forge/common.ts';
import {resetPullRequestCache} from '../git-local.ts';
import {PullRequestReviewStore} from '../pull-request-review-store.ts';
import {
  addPendingComment, discardPendingReview, filesViewed, listCommitFiles, listPullCommits, pendingReview, removePendingComment, repinPendingReview,
  setFilesViewed, submitPendingReview,
} from '../github-pr-code.ts';
import type {DomainContext, DomainModule} from './types.ts';

/** Pull request domain. Handlers are keyed by the command names in shared/domains/github-protocol.ts; the names say
 *  `github.` for history, but each call goes to the folder's forge (#329): GitHub through runtime/github.ts (the user's
 *  `gh` session), GitLab merge requests and Bitbucket pull requests through runtime/forge/. Tokens never pass through here. */
export function createGitHubDomain(context: DomainContext): DomainModule {
  const folder = (value: unknown): Folder => {
    if (typeof value !== 'string' || !value || value.length > 128) throw new Error('Choose a folder.');
    return context.folderFor(value);
  };
  const number = (value: unknown) => value as number;
  const refresh = (input: Record<string, unknown>) => input.refresh === true;
  /** Local refs changed (a push, a merge): let the summary card and Changes refresh. */
  const changed = (target: Folder) => { resetPullRequestCache(); context.emit({type: 'workspaceChanged', folderId: target.id}); };
  /** The folder and its forge. */
  const at = async (input: Record<string, unknown>) => { const target = folder(input.folderId); return {target, path: target.path, forge: await forgeFor(target.path)}; };
  /** #1331: many folders at once. Unknown ids are skipped: a folder removed while the screen was open is not an error.
   *  #1368: a folder whose path is gone on disk is left out too, and named in `missing`, so the others still load. */
  const resolveMany = async (value: unknown) => {
    const ids = (Array.isArray(value) ? value : []).filter((id): id is string => typeof id === 'string' && !!id && id.length <= 128).slice(0, 200);
    const folders: Array<{folderId: string; path: string; forge: Awaited<ReturnType<typeof forgeFor>>}> = [];
    const missing: Array<{folderId: string; message: string}> = [];
    for (const id of [...new Set(ids)]) {
      let target: Folder;
      try { target = context.folderFor(id); } catch { continue; }
      if (!(await fs.stat(target.path).then(stat => stat.isDirectory(), () => false))) {
        missing.push({folderId: target.id, message: `This folder no longer exists at ${target.path}. Relink it from the sidebar.`});
        continue;
      }
      folders.push({folderId: target.id, path: target.path, forge: await forgeFor(target.path)});
    }
    return {folders, missing};
  };
  const many = async (value: unknown) => (await resolveMany(value)).folders;
  /** A search across folders, with each missing folder reported beside the others' results on the first page (Load more
   *  only follows cursors, so it says nothing new about them). */
  const withMissing = async <R extends {errors: Array<{folderId?: string; message: string}>}>(input: Record<string, unknown>, search: (folders: Awaited<ReturnType<typeof many>>) => Promise<R>): Promise<R> => {
    const {folders, missing} = await resolveMany(input.folderIds);
    const result = await search(folders);
    const firstPage = !input.cursors || typeof input.cursors !== 'object' || Object.keys(input.cursors).length === 0;
    return missing.length && firstPage ? {...result, errors: [...missing, ...result.errors]} : result;
  };
  /** The first answer per name across the GitHub folders; the first failure, when nothing answered. */
  const gather = async <T>(folders: Awaited<ReturnType<typeof many>>, read: (path: string) => Promise<T[]>, key: (item: T) => string) => {
    const seen = new Map<string, T>(); let error: string | undefined;
    await Promise.all(folders.filter(folder => folder.forge.kind === 'github').map(folder => read(folder.path).then(items => {
      for (const item of items) if (!seen.has(key(item).toLowerCase())) seen.set(key(item).toLowerCase(), item);
    }, cause => { error ??= cause instanceof Error ? cause.message : String(cause); })));
    return {items: [...seen.values()], ...(seen.size === 0 && error ? {error} : {})};
  };
  /** #1331: the folder's issues on its forge; a host without them is refused, naming the host. */
  const issues = async (input: Record<string, unknown>) => {
    const {target, path, forge} = await at(input);
    return {folderId: target.id, path, issues: forge.issues ?? unsupportedIssues(forge.kind)};
  };
  const text = (value: unknown) => typeof value === 'string' ? value : undefined;
  // #1331 part 6: the Code tab's Viewed marks and pending review, kept in the runtime database.
  const reviews = new PullRequestReviewStore(() => context.db());
  /** The Code tab's scope picker, Viewed marks and pending review are GitHub-only for now. */
  const onGitHub = async (input: Record<string, unknown>) => {
    const {path, forge} = await at(input);
    if (forge.kind !== 'github') throw new Error('The Code tab’s commits, Viewed marks and pending reviews are GitHub-only for now.');
    return path;
  };
  return {handlers: {
    'github.issue.search': async input => withMissing(input, folders => searchIssuesAcrossForges(folders, {
      folderIds: [], state: input.state === 'closed' || input.state === 'all' ? input.state : 'open',
      involvement: input.involvement === 'assigned' || input.involvement === 'authored' || input.involvement === 'mentioned' ? input.involvement : 'all',
      ...(input.sort === 'created' ? {sort: 'created' as const} : {}),
      ...(typeof input.q === 'string' ? {q: input.q} : {}),
      ...(Array.isArray(input.labels) ? {labels: input.labels.filter((label): label is string => typeof label === 'string').slice(0, 20)} : {}),
      ...(typeof input.assignee === 'string' && input.assignee ? {assignee: input.assignee.slice(0, 100)} : {}),
      ...(input.cursors && typeof input.cursors === 'object' ? {cursors: Object.fromEntries(Object.entries(input.cursors as Record<string, unknown>).filter(([, cursor]) => typeof cursor === 'string')) as Record<string, string>} : {}),
      ...(typeof input.first === 'number' ? {first: input.first} : {}),
      refresh: refresh(input),
    })),
    'github.issue.get': async input => { const {folderId, path, issues: read} = await issues(input); return {...await read.get(path, number(input.number), refresh(input)), folderId}; },
    'github.issue.comments': async input => { const {path, issues: read} = await issues(input); return read.comments(path, number(input.number), input.before); },
    'github.issue.candidates': async input => { const {path, issues: read} = await issues(input); return read.candidates(path, refresh(input)); },
    'github.issue.comment': async input => { const {path, issues: write} = await issues(input); return write.comment(path, number(input.number), input.body); },
    'github.issue.setState': async input => { const {path, issues: write} = await issues(input); return write.setState(path, number(input.number), input.state); },
    'github.issue.update': async input => {
      const {path, issues: write} = await issues(input);
      return write.update(path, number(input.number), {...(input.title !== undefined ? {title: text(input.title) ?? ''} : {}), ...(input.body !== undefined ? {body: text(input.body) ?? ''} : {})});
    },
    'github.issue.labels': async input => { const {path, issues: write} = await issues(input); return write.setLabels(path, number(input.number), input.labels); },
    'github.issue.assignees': async input => { const {path, issues: write} = await issues(input); return write.setAssignees(path, number(input.number), input.assignees); },
    'github.pr.search': async input => withMissing(input, folders => searchAcrossForges(folders, {
      folderIds: [], state: input.state === 'closed' || input.state === 'merged' || input.state === 'all' ? input.state : 'open',
      involvement: input.involvement === 'reviewing' || input.involvement === 'authored' ? input.involvement : 'all',
      ...(typeof input.q === 'string' ? {q: input.q} : {}),
      ...(input.filters && typeof input.filters === 'object' ? {filters: input.filters} : {}),
      ...(input.cursors && typeof input.cursors === 'object' ? {cursors: Object.fromEntries(Object.entries(input.cursors as Record<string, unknown>).filter(([, cursor]) => typeof cursor === 'string')) as Record<string, string>} : {}),
      ...(typeof input.first === 'number' ? {first: input.first} : {}),
      refresh: refresh(input),
    })),
    'github.repo.labels': async input => {
      const {items, error} = await gather<PullRequestLabel>(await many(input.folderIds), path => repoLabels(path, refresh(input)), label => label.name);
      return {labels: items.sort((a, b) => a.name.localeCompare(b.name)), ...(error ? {error} : {})};
    },
    'github.repo.authors': async input => {
      const {items, error} = await gather<PullRequestActor>(await many(input.folderIds), path => repoAuthors(path, input.query), author => author.login);
      return {authors: items.slice(0, 30), ...(error ? {error} : {})};
    },
    'github.pr.log': async input => {
      const {path,forge}=await at(input);
      if(forge.kind==='github') return pullRequestLog(path,Number(input.page),refresh(input));
      const [repo,rows]=await Promise.all([forge.repo(path,refresh(input)),forge.list(path)]);
      if(!rows.available) throw new Error(rows.reason || 'Could not read open requests.');
      return {repo:repo.nameWithOwner,more:false,openOnly:true,items:rows.items.map(row=>({
        number:row.number,title:row.title,url:row.url,state:'open' as const,draft:row.isDraft,headRef:row.headRefName,
        author:'',headSha:'',baseRef:'',updatedAt:'',
      }))};
    },
    'github.repo': async input => { const {path, forge} = await at(input); return forge.repo(path, refresh(input), input.viewer === true); },
    'github.pr.draft': async input => { const {path, forge} = await at(input); return forge.draft(path, input.base); },
    'github.pr.create': async input => {
      const {target, path, forge} = await at(input);
      try { return await forge.create(path, {base: input.base, title: input.title, body: input.body, draft: input.draft, push: input.push}); }
      finally { changed(target); }
    },
    'github.pr.get': async input => {
      const {path, forge} = await at(input);
      // #1331: the detail panel's read adds behind-by, permissions and capabilities where the host has them.
      return input.detail === true && forge.detail ? forge.detail(path, number(input.number), refresh(input)) : forge.get(path, number(input.number), refresh(input));
    },
    'github.pr.checks': async input => { const {path, forge} = await at(input); return forge.checks(path, number(input.number), refresh(input), input.headSha); },
    'github.pr.files': async input => { const {path, forge} = await at(input); return forge.files(path, number(input.number), refresh(input), input.headSha); },
    'github.pr.threads': async input => { const {path, forge} = await at(input); return forge.threads(path, number(input.number), refresh(input)); },
    'github.pr.conversation': async input => { const {path, forge} = await at(input); return forge.conversation(path, number(input.number), refresh(input)); },
    'github.pr.comment': async input => { const {path, forge} = await at(input); return forge.comment(path, number(input.number), input.body); },
    'github.pr.reviewComment': async input => { const {path, forge} = await at(input); return forge.reviewComment(path, number(input.number), {path: input.path, line: input.line, side: input.side, body: input.body}); },
    'github.pr.reply': async input => { const {path, forge} = await at(input); return forge.reply(path, number(input.number), input.threadId, input.body); },
    'github.pr.resolve': async input => { const {path, forge} = await at(input); return forge.resolve(path, number(input.number), input.threadId, input.resolved === true); },
    'github.pr.ready': async input => { const {path, forge} = await at(input); return forge.ready(path, number(input.number)); },
    'github.pr.requestReview': async input => { const {path, forge} = await at(input); return forge.requestReviewers(path, number(input.number), input.reviewers); },
    'github.pr.review': async input => { const {path, forge} = await at(input); return forge.review(path, number(input.number), input.event, input.body, input.expectedHeadSha); },
    'github.issue.summary': async input => {
      const {path, forge} = await at(input);
      if (forge.kind !== 'github') throw new Error('Issues are read from GitHub only for now.');
      return getIssueSummary(path, number(input.number), refresh(input));
    },
    'github.pr.merge': async input => {
      const {target, path, forge} = await at(input);
      const result = await forge.merge(path, number(input.number), input.method, input.expectedHeadSha);
      changed(target);
      return result;
    },
    // #1331: the pull request detail panel.
    'github.pr.mergeRules': async input => {
      const {path, forge} = await at(input);
      // A host without branch rules here never blocks a merge on them.
      return forge.mergeRules ? forge.mergeRules(path, number(input.number), refresh(input)) : {requiresConversationResolution: false, unresolvedThreads: 0, unresolvedThreadsBlockMerge: false};
    },
    'github.pr.update': async input => {
      const {target, path, forge} = await at(input);
      if (!forge.update) return unsupported(forge.kind, 'Editing from here');
      const result = await forge.update(path, number(input.number), {title: input.title, body: input.body, state: input.state, base: input.base});
      if (input.state !== undefined) changed(target);
      return result;
    },
    'github.pr.convertToDraft': async input => { const {path, forge} = await at(input); return forge.convertToDraft ? forge.convertToDraft(path, number(input.number)) : unsupported(forge.kind, 'Converting to a draft from here'); },
    'github.pr.updateBranch': async input => {
      const {target, path, forge} = await at(input);
      if (!forge.updateBranch) return unsupported(forge.kind, 'Updating the branch from here');
      const result = await forge.updateBranch(path, number(input.number), input.method, input.expectedHeadSha);
      changed(target);
      return result;
    },
    'github.pr.deleteBranch': async input => {
      const {target, path, forge} = await at(input);
      if (!forge.deleteBranch) return unsupported(forge.kind, 'Deleting the branch from here');
      const result = await forge.deleteBranch(path, number(input.number));
      changed(target);
      return result;
    },
    'github.pr.autoMerge': async input => { const {path, forge} = await at(input); return forge.autoMerge ? forge.autoMerge(path, number(input.number), input.enable === true, input.method, input.expectedHeadSha) : unsupported(forge.kind, 'Auto-merge'); },
    // #1331 part 5: the Timeline and the reviewer and label pickers.
    'github.pr.activity': async input => { const {path, forge} = await at(input); return forge.activity ? forge.activity(path, number(input.number), refresh(input)) : unsupported(forge.kind, 'The activity timeline'); },
    'github.pr.candidates': async input => { const {path, forge} = await at(input); return forge.candidates ? forge.candidates(path, number(input.number), refresh(input)) : unsupported(forge.kind, 'Labels and reviewers from here'); },
    'github.pr.labels': async input => { const {path, forge} = await at(input); return forge.setLabels ? forge.setLabels(path, number(input.number), input.labels) : unsupported(forge.kind, 'Changing labels from here'); },
    'github.pr.removeReviewers': async input => { const {path, forge} = await at(input); return forge.removeReviewers ? forge.removeReviewers(path, number(input.number), input.reviewers) : unsupported(forge.kind, 'Taking back review requests from here'); },
    'github.pr.checkout': async input => {
      const {target, path, forge} = await at(input);
      if (input.mode !== 'worktree' && input.mode !== 'local') throw new Error('Choose where to check it out.');
      if (input.mode === 'local') {
        if (!forge.checkoutHere) return unsupported(forge.kind, 'Checking out from here');
        const {branch} = await forge.checkoutHere(path, number(input.number));
        changed(target);
        return {mode: 'local' as const, branch, folderId: target.id, path};
      }
      if (!forge.fetchHead) return unsupported(forge.kind, 'Checking out from here');
      const head = await forge.fetchHead(path, number(input.number));
      const worktree = await context.invoke('git.worktree.create', {folderId: target.id, branch: head.branch, ...(head.exists ? {} : {base: head.sha})});
      return {mode: 'worktree' as const, branch: worktree.branch, folderId: worktree.folder.id, path: worktree.path};
    },
    // #1331 part 6: the Code tab.
    'github.pr.commits': async input => listPullCommits(await onGitHub(input), input.number, input.headSha, refresh(input)),
    'github.pr.commitFiles': async input => listCommitFiles(await onGitHub(input), input.number, input.sha, refresh(input)),
    'github.pr.viewed': async input => filesViewed(reviews, await onGitHub(input), input.number, input.headSha),
    'github.pr.setViewed': async input => setFilesViewed(reviews, await onGitHub(input), input.number, input.headSha, input.files),
    'github.pr.pendingReview': async input => pendingReview(reviews, await onGitHub(input), input.number),
    'github.pr.pendingReview.add': async input => addPendingComment(reviews, await onGitHub(input), input.number, input.headSha, input),
    'github.pr.pendingReview.remove': async input => removePendingComment(reviews, await onGitHub(input), input.number, input.id),
    'github.pr.pendingReview.discard': async input => discardPendingReview(reviews, await onGitHub(input), input.number),
    'github.pr.pendingReview.repin': async input => repinPendingReview(reviews, await onGitHub(input), input.number, input.headSha),
    'github.pr.pendingReview.submit': async input => submitPendingReview(reviews, await onGitHub(input), input.number, {event: input.event, body: input.body, expectedHeadSha: input.expectedHeadSha}),
  }};
}

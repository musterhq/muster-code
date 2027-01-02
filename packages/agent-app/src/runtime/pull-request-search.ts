/**
 * #1331: the Pull requests screen's one read across every folder. Folders are grouped by their forge: a forge with a
 * search (GitHub) gets all of its folders in one call, which batches them per account; a forge without one (GitLab,
 * Bitbucket) falls back to its open-request `list` per folder, filtered here, and its repository is reported in
 * `openOnly` so the screen can say that closed and merged requests are not listed for it. One folder failing never
 * hides the others: it comes back in `errors`.
 */
import type {PullRequestRow, PullRequestSearchInput, PullRequestSearchResult} from '../shared/domains/github-protocol.ts';
import type {Forge} from './forge/types.ts';

export interface SearchFolder {folderId: string; path: string; forge: Forge}

const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const hostOf = (url: string, fallback: string) => { try { return new URL(url).host.toLowerCase(); } catch { return fallback; } };

/** A forge without search: its open requests, narrowed by state and the search words as far as `list` can say. */
async function listFallback(folder: SearchFolder, input: PullRequestSearchInput): Promise<PullRequestSearchResult> {
  const result: PullRequestSearchResult = {rows: [], cursors: {}, errors: [], openOnly: [], viewers: {}};
  try {
    const [repo, list] = await Promise.all([folder.forge.repo(folder.path, input.refresh === true), folder.forge.list(folder.path)]);
    result.openOnly.push(repo.nameWithOwner);
    if (!list.available) { result.errors.push({folderId: folder.folderId, repository: repo.nameWithOwner, message: list.reason || 'Could not read open requests.'}); return result; }
    // Only open requests are listed, and no author is known, so authored and review requests can't be told apart.
    if (input.state === 'closed' || input.state === 'merged' || input.involvement === 'authored' || input.involvement === 'reviewing') return result;
    const words = (input.q ?? '').trim().toLowerCase().split(/\s+/).filter(word => word && !word.includes(':'));
    const host = hostOf(repo.url, folder.forge.kind);
    for (const item of list.items) {
      if (input.filters?.draft === 'only' && !item.isDraft) continue;
      if (input.filters?.draft === 'hide' && item.isDraft) continue;
      const haystack = `${item.title} #${item.number} ${item.headRefName}`.toLowerCase();
      if (!words.every(word => haystack.includes(word.replace(/^#/, '')))) continue;
      const row: PullRequestRow = {
        folderId: folder.folderId, host, repository: repo.nameWithOwner, number: item.number, title: item.title, url: item.url,
        state: 'open', isDraft: item.isDraft, createdAt: '', updatedAt: '', additions: 0, deletions: 0, author: null, labels: [],
        viewerReviewRequested: false, viewerDidAuthor: false, headBranch: item.headRefName, baseBranch: '',
      };
      result.rows.push(row);
    }
  } catch (error) {
    result.errors.push({folderId: folder.folderId, message: message(error)});
  }
  return result;
}

export async function searchAcrossForges(folders: SearchFolder[], input: PullRequestSearchInput): Promise<PullRequestSearchResult> {
  const result: PullRequestSearchResult = {rows: [], cursors: {}, errors: [], openOnly: [], viewers: {}};
  const searchable = new Map<Forge, SearchFolder[]>();
  const fallback: SearchFolder[] = [];
  for (const folder of folders) {
    if (folder.forge.search) searchable.set(folder.forge, [...(searchable.get(folder.forge) ?? []), folder]);
    // Load more only follows cursors, and a list has none.
    else if (!input.cursors || Object.keys(input.cursors).length === 0) fallback.push(folder);
  }
  const answers = await Promise.all([
    ...[...searchable].map(([forge, group]) => forge.search!(group.map(folder => ({root: folder.path, folderId: folder.folderId})), input)
      .catch((error): PullRequestSearchResult => ({rows: [], cursors: {}, errors: group.map(folder => ({folderId: folder.folderId, message: message(error)})), openOnly: [], viewers: {}}))),
    ...fallback.map(folder => listFallback(folder, input)),
  ]);
  const seen = new Set<string>();
  for (const answer of answers) {
    for (const row of answer.rows) {
      // Two folders on one repository list each pull request once.
      const key = `${row.host} ${row.repository.toLowerCase()} ${row.number}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.rows.push(row);
    }
    Object.assign(result.cursors, answer.cursors);
    result.errors.push(...answer.errors);
    for (const repository of answer.openOnly) if (!result.openOnly.includes(repository)) result.openOnly.push(repository);
    Object.assign(result.viewers, answer.viewers);
  }
  return result;
}

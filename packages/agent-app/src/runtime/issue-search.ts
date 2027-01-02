/**
 * #1331 Issues screen: the one read across every folder. Folders are grouped by their forge: a forge with issues (GitHub)
 * gets all of its folders in one call, which batches them per account; a forge without (GitLab, Bitbucket) is named as a
 * tracker that cannot be read here, with a message naming the host, so the screen says so where its rows would be. One
 * folder failing never hides the others: it comes back in `errors`.
 *
 * Portions derived from T3 Code (apps/server/src/issue/IssueService.ts at 62a7f1bc: trackers listed whether or not they
 * answer), Copyright (c) 2026 T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md.
 */
import type {IssueSearchInput, IssueSearchResult, IssueTracker} from '../shared/domains/github-protocol.ts';
import {hosted, issuesUnsupportedMessage} from './forge/common.ts';
import type {Forge} from './forge/types.ts';

export interface IssueSearchFolder {folderId: string; path: string; forge: Forge}

const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const empty = (): IssueSearchResult => ({rows: [], cursors: {}, errors: [], trackers: [], viewers: {}});

/** A tracker Muster cannot read issues from: named with its host, once per host, with the folders on it. */
async function unreadable(folders: IssueSearchFolder[]): Promise<IssueTracker[]> {
  const byHost = new Map<string, IssueTracker>();
  for (const folder of folders) {
    const kind = folder.forge.kind;
    let host = kind === 'bitbucket' ? 'bitbucket.org' : kind === 'gitlab' ? 'gitlab.com' : 'github.com';
    try { host = (await hosted(folder.path, kind)).host.toLowerCase(); } catch { /* no remote for this host: keep its usual name */ }
    const key = `${kind} ${host}`;
    const tracker = byHost.get(key) ?? {tracker: kind, host, folderIds: [], configured: false, detail: issuesUnsupportedMessage(kind)};
    tracker.folderIds.push(folder.folderId);
    byHost.set(key, tracker);
  }
  return [...byHost.values()];
}

export async function searchIssuesAcrossForges(folders: IssueSearchFolder[], input: IssueSearchInput): Promise<IssueSearchResult> {
  const result = empty();
  const searchable = new Map<Forge, IssueSearchFolder[]>();
  const others: IssueSearchFolder[] = [];
  for (const folder of folders) {
    if (folder.forge.issues) searchable.set(folder.forge, [...(searchable.get(folder.forge) ?? []), folder]);
    else others.push(folder);
  }
  const answers = await Promise.all([...searchable].map(([forge, group]) => forge.issues!.search(group.map(folder => ({root: folder.path, folderId: folder.folderId})), input)
    .catch((error): IssueSearchResult => ({...empty(), errors: group.map(folder => ({folderId: folder.folderId, message: message(error)}))}))));
  const seen = new Set<string>();
  for (const answer of answers) {
    for (const row of answer.rows) {
      // Two folders on one repository list each issue once.
      const key = `${row.host} ${row.repository.toLowerCase()} ${row.number}`;
      if (seen.has(key)) continue;
      seen.add(key);
      result.rows.push(row);
    }
    Object.assign(result.cursors, answer.cursors);
    result.errors.push(...answer.errors);
    result.trackers.push(...answer.trackers);
    Object.assign(result.viewers, answer.viewers);
  }
  // Load more only follows cursors, and these trackers have none; the first read names them.
  if (others.length && (!input.cursors || Object.keys(input.cursors).length === 0)) result.trackers.push(...await unreadable(others));
  return result;
}

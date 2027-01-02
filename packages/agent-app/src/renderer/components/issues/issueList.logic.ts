/**
 * #1331 Issues screen: the pure list logic. Rows grouped per tracker (so a tracker that cannot be read says so where its
 * rows would be), their order, the filter pickers' facets, the event sentences and the pickers' write diff.
 *
 * Portions derived from T3 Code (packages/client-runtime/src/issue-list.ts, issuePresentation.ts and issue-selection.ts,
 * apps/web/src/components/issue/IssueListFilterPickers.logic.ts at 62a7f1bc), Copyright (c) 2026 T3 Tools Inc., MIT License.
 * See THIRD_PARTY_NOTICES.md.
 */
import type {IssueEvent, IssueListSort, IssueRow, IssueSearchResult, IssueState, IssueStateTarget, IssueTracker, PullRequestActor} from '../../../shared/domains/github-protocol.ts';
import type {PullRequestAuthorFacet, PullRequestLabelFacet} from '../pulls/pullRequestList.logic.ts';

export const TRACKER_NAMES: Record<IssueTracker['tracker'], string> = {github: 'GitHub', gitlab: 'GitLab', bitbucket: 'Bitbucket'};

export function issueEntryKey(entry: Pick<IssueRow, 'host' | 'repository' | 'number'>): string {
  return `${entry.host.toLowerCase()} ${entry.repository.toLowerCase()} ${entry.number}`;
}
export const issueTrackerKey = (tracker: Pick<IssueTracker, 'tracker' | 'host'>) => `${tracker.tracker} ${tracker.host.toLowerCase()}`;

export interface IssueGroupError {readonly label: string; readonly message: string}
export interface IssueGroup {
  readonly tracker: IssueTracker;
  readonly rows: ReadonlyArray<IssueRow>;
  /** Repositories (or folders) of this tracker that could not be read. */
  readonly errors: ReadonlyArray<IssueGroupError>;
  /** Some repository of this tracker has another page. */
  readonly more: boolean;
}

const time = (iso: string | null | undefined) => { const ms = iso ? Date.parse(iso) : NaN; return Number.isFinite(ms) ? ms : null; };
/** Newest first by the chosen time; a row without one goes last; the number breaks ties, newest first. */
export function sortIssues(rows: ReadonlyArray<IssueRow>, sort: IssueListSort): IssueRow[] {
  return [...rows].sort((a, b) => {
    const left = time(sort === 'created' ? a.createdAt : a.updatedAt), right = time(sort === 'created' ? b.createdAt : b.updatedAt);
    if (left === null || right === null) return Number(left === null) - Number(right === null) || b.number - a.number;
    return right - left || b.number - a.number;
  });
}

/** One group per tracker, in name order; rows sorted; errors named by repository or folder. `host` keeps one tracker. */
export function groupIssues(data: Pick<IssueSearchResult, 'rows' | 'errors' | 'trackers' | 'cursors'>, sort: IssueListSort, folderName: (id: string) => string | undefined, host?: string): IssueGroup[] {
  const trackers = [...data.trackers].filter(tracker => host === undefined || tracker.host.toLowerCase() === host.toLowerCase())
    .sort((a, b) => issueTrackerKey(a).localeCompare(issueTrackerKey(b)));
  return trackers.map(tracker => {
    const folders = new Set(tracker.folderIds);
    const rows = data.rows.filter(row => row.host.toLowerCase() === tracker.host.toLowerCase() && (folders.size === 0 || folders.has(row.folderId)));
    const errors = data.errors.filter(error => error.folderId !== undefined && folders.has(error.folderId))
      .map(error => ({label: error.repository ?? folderName(error.folderId!) ?? 'A folder', message: error.message}));
    // Only GitHub pages by cursor; a cursor is kept per repository.
    const more = tracker.configured && tracker.tracker === 'github' && Object.keys(data.cursors).length > 0;
    return {tracker, rows: sortIssues(rows, sort), errors, more};
  });
}

/** Errors no tracker claims (a folder whose repository could not be read at all). */
export function looseIssueErrors(data: Pick<IssueSearchResult, 'errors' | 'trackers'>, folderName: (id: string) => string | undefined): IssueGroupError[] {
  const claimed = new Set(data.trackers.flatMap(tracker => tracker.folderIds));
  return data.errors.filter(error => error.folderId === undefined || !claimed.has(error.folderId))
    .map(error => ({label: error.repository ?? (error.folderId ? folderName(error.folderId) : undefined) ?? 'A folder', message: error.message}));
}

/** The labels and assignees seen in the loaded rows, most used first, for the filter pickers. */
export function collectIssueFacets(rows: ReadonlyArray<IssueRow>): {labels: PullRequestLabelFacet[]; assignees: PullRequestAuthorFacet[]} {
  const labels = new Map<string, PullRequestLabelFacet>(), people = new Map<string, {actor: PullRequestActor; count: number}>();
  for (const row of rows) {
    for (const label of row.labels) {
      const key = label.name.toLowerCase(), held = labels.get(key);
      labels.set(key, {...(held ?? label), count: (held?.count ?? 0) + 1});
    }
    for (const actor of row.assignees) {
      const key = actor.login.toLowerCase(), held = people.get(key);
      people.set(key, {actor: held?.actor ?? actor, count: (held?.count ?? 0) + 1});
    }
  }
  const byCount = <T extends {count: number}>(key: (item: T) => string) => (a: T, b: T) => b.count - a.count || key(a).localeCompare(key(b));
  return {
    labels: [...labels.values()].sort(byCount(label => label.name)),
    assignees: [...people.values()].sort(byCount(item => item.actor.login)).map(item => ({...item, mergedCount: 0})),
  };
}

/** The sentence after the actor's name for one event. */
export function issueEventSentence(event: Pick<IssueEvent, 'kind' | 'detail'>): string {
  const detail = event.detail;
  switch (event.kind) {
    case 'closed': return detail ? `closed this as ${detail.toLowerCase()}` : 'closed this';
    case 'reopened': return 'reopened this';
    case 'labeled': return detail ? `added the ${detail} label` : 'added a label';
    case 'unlabeled': return detail ? `removed the ${detail} label` : 'removed a label';
    case 'assigned': return detail ? `assigned ${detail}` : 'assigned someone';
    case 'unassigned': return detail ? `unassigned ${detail}` : 'unassigned someone';
    case 'renamed': return detail ? `renamed this to “${detail}”` : 'renamed this';
    case 'referenced': return detail ? `referenced this from ${detail}` : 'referenced this';
  }
}

/** A picker's choice list: the names picked so far flipped by one toggle. */
export function togglePick(picked: ReadonlyArray<string>, name: string): string[] {
  const key = name.toLowerCase();
  return picked.some(item => item.toLowerCase() === key) ? picked.filter(item => item.toLowerCase() !== key) : [...picked, name];
}
/** The names to write when a picker closes, or null when they equal what the issue has. */
export function pickerWrite(current: ReadonlyArray<string>, picked: ReadonlyArray<string>): string[] | null {
  const had = new Set(current.map(name => name.toLowerCase())), want = new Set(picked.map(name => name.toLowerCase()));
  return had.size === want.size && [...had].every(name => want.has(name)) ? null : [...picked];
}

/** What the state menu offers: closing reasons for an open issue, Reopen for a closed one (GitHub cannot change a reason). */
export function issueStateChoices(state: IssueState, states: ReadonlyArray<IssueState>): Array<{target: IssueStateTarget; label: string; state: IssueState}> {
  if (state.category === 'closed') {
    const open = states.find(item => item.category === 'open');
    return open ? [{target: 'open', label: 'Reopen', state: open}] : [];
  }
  return states.filter(item => item.category === 'closed' && item.closeReason).map(item => ({target: item.closeReason!, label: item.name, state: item}));
}

/**
 * #1331 Pull requests screen: the pure list logic (status word, grouping, filters, sort, search ranking, filter pickers).
 * Ported from an MIT-licensed upstream (see THIRD_PARTY_NOTICES.md); adapted to Muster's row shape and its Watching list.
 */
import type {
  PullRequestActor, PullRequestInvolvement, PullRequestLabel, PullRequestListFilters, PullRequestListState, PullRequestRow,
} from '../../../shared/domains/github-protocol.ts';

export type PullRequestListSort = 'ready' | 'blocked' | 'updated' | 'newest' | 'oldest' | 'largest' | 'smallest';
export type PullRequestGroupKey = 'reviewRequested' | 'authored' | 'others' | 'watching';

export interface PullRequestGroup<Entry extends PullRequestRow = PullRequestRow> {
  readonly key: PullRequestGroupKey;
  readonly label: string;
  readonly entries: ReadonlyArray<Entry>;
}
export interface PullRequestAuthorFacet {readonly actor: PullRequestActor; readonly count: number; readonly mergedCount: number}
export interface PullRequestLabelFacet extends PullRequestLabel {readonly count: number}
/** Host → the signed-in login. */
export type PullRequestViewers = Readonly<Record<string, string>>;

export const GROUP_LABELS: Record<PullRequestGroupKey, string> = {
  reviewRequested: 'Review requested',
  authored: 'Authored',
  others: 'Others',
  watching: 'Watching',
};

// ---------------------------------------------------------------------------
// Small helpers

export function toSortableTimestamp(iso: string | undefined | null): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}
/** Newest first; a row without a time goes last. */
export function compareUpdateTimestamps(left: number | null, right: number | null): number {
  if (left === null || right === null) return Number(left === null) - Number(right === null);
  return right - left;
}
export function sortPullRequestsByRecency<Entry extends PullRequestRow>(entries: ReadonlyArray<Entry>): Entry[] {
  return entries
    .map(entry => ({entry, updated: toSortableTimestamp(entry.updatedAt)}))
    .sort((left, right) => compareUpdateTimestamps(left.updated, right.updated))
    .map(({entry}) => entry);
}
/** Accents and case folded away, so "resume" finds "Résumé". */
export function foldSearch(value: string): string {
  return value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}
function normalize(value: string | null | undefined): string | null {
  const trimmed = value?.trim().toLowerCase() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}
function filterQueryMatcher(query: string): (value: string) => boolean {
  const plain = query.trim().toLowerCase();
  const folded = foldSearch(query.trim());
  return value => value.toLowerCase().includes(plain) || foldSearch(value).includes(folded);
}
/** A label colour from the host as `#rrggbb`, or null when it is not one. */
export function pullRequestLabelColor(color: string | null | undefined): string | null {
  const hex = color?.trim().replace(/^#/, '') ?? '';
  return /^[0-9a-fA-F]{6}$/.test(hex) ? `#${hex}` : null;
}
export function pullRequestEntryKey(entry: Pick<PullRequestRow, 'host' | 'repository' | 'number'>): string {
  return `${entry.host}:${entry.repository.toLowerCase()}#${entry.number}`;
}

// ---------------------------------------------------------------------------
// Status word

export type PullRequestStatusKind =
  | 'checks-failing' | 'conflict' | 'changes-requested' | 'draft' | 'your-review' | 'checks-running' | 'review-required' | 'ready' | 'approved' | 'checks-passing';
export interface PullRequestStatusWord {readonly kind: PullRequestStatusKind; readonly label: string}

/**
 * What an open pull request waits on, in words: failing checks first, then conflicts, requested changes, a draft, your
 * review, running checks, a missing review, and last ready or passing. Null when there is nothing to say, so the row
 * keeps its time-only layout.
 */
export function pullRequestRowStatus(entry: PullRequestRow): PullRequestStatusWord | null {
  if (entry.state !== 'open') return null;
  if (entry.checksState === 'failing') return {kind: 'checks-failing', label: 'Checks failing'};
  // A draft's conflict outranks the draft here.
  if (entry.mergeability === 'conflicting') return {kind: 'conflict', label: entry.baseBranch ? `Conflicts with ${entry.baseBranch}` : 'Has conflicts'};
  if (entry.reviewDecision === 'changes-requested') return {kind: 'changes-requested', label: 'Changes requested'};
  if (entry.isDraft) return {kind: 'draft', label: 'Draft'};
  if (entry.viewerReviewRequested) return {kind: 'your-review', label: 'Your review'};
  if (entry.checksState === 'pending') return {kind: 'checks-running', label: 'Checks running'};
  if (entry.reviewDecision === 'review-required') return {kind: 'review-required', label: 'Review required'};
  if (entry.reviewDecision === 'approved') return entry.checksState === undefined ? {kind: 'approved', label: 'Approved'} : {kind: 'ready', label: 'Ready to merge'};
  return entry.checksState === 'passing' ? {kind: 'checks-passing', label: 'Checks passing'} : null;
}

// ---------------------------------------------------------------------------
// Rank tiers

type RankStatus = Pick<PullRequestRow, 'state' | 'mergeability' | 'reviewDecision' | 'checksState' | 'isDraft'>;
/** What the author should do first: conflicts, then requested changes, failing checks, drafts; ready ones last. */
export function pullRequestAuthorPriority(entry: RankStatus): number {
  if (entry.state !== 'open') return 6;
  if (entry.mergeability === 'conflicting') return 0;
  if (entry.reviewDecision === 'changes-requested') return 1;
  if (entry.checksState === 'failing') return 2;
  if (entry.isDraft) return 3;
  if (entry.checksState === 'passing' && entry.reviewDecision === 'approved') return 5;
  return 4;
}
/** Closest to merging first: approved and passing, then passing, then the rest; conflicts last. */
export function pullRequestMergeReadinessTier(entry: RankStatus): number {
  if (entry.mergeability === 'conflicting') return 4;
  if (entry.state !== 'open') return 3;
  if (entry.isDraft) return 2;
  if (entry.checksState === 'passing' && entry.reviewDecision === 'approved') return 0;
  if (entry.checksState === 'passing') return 1;
  return 2;
}

// ---------------------------------------------------------------------------
// Involvement, filters and groups

export function pullRequestEntryViewer(entry: PullRequestRow, viewers: PullRequestViewers): string | null {
  return normalize(viewers[entry.host]);
}
function isAuthoredByViewer(entry: PullRequestRow, viewers: PullRequestViewers): boolean {
  if (entry.viewerDidAuthor) return true;
  const viewer = pullRequestEntryViewer(entry, viewers);
  return viewer !== null && normalize(entry.author?.login) === viewer;
}

export function filterPullRequestsByInvolvement<Entry extends PullRequestRow>(
  entries: ReadonlyArray<Entry>, viewers: PullRequestViewers, involvement: PullRequestInvolvement, watched?: ReadonlySet<string>,
): ReadonlyArray<Entry> {
  if (involvement === 'reviewing') return entries.filter(entry => entry.viewerReviewRequested);
  if (involvement === 'authored') return entries.filter(entry => isAuthoredByViewer(entry, viewers));
  // Watched pull requests are named `owner/repo#N`, whatever folder they were watched through.
  if (involvement === 'watching') return entries.filter(entry => watched?.has(`${entry.repository.toLowerCase()}#${entry.number}`) ?? false);
  return entries;
}

export function narrowPullRequestsToState<Entry extends PullRequestRow>(entries: ReadonlyArray<Entry>, state: PullRequestListState): ReadonlyArray<Entry> {
  return state === 'all' ? entries : entries.filter(entry => entry.state === state);
}

/** The filters the host applies, checked again on the loaded rows (a snapshot, a list-only host, the Watching list). */
export function matchesPullRequestFilters(entry: PullRequestRow, filters: PullRequestListFilters): boolean {
  const labels = entry.labels.map(label => label.name.trim().toLowerCase());
  const holds = (label: string) => labels.includes(label.trim().toLowerCase());
  return (
    (filters.draft === undefined || entry.isDraft === (filters.draft === 'only')) &&
    (filters.review === undefined || (filters.review === 'none' ? entry.reviewDecision === undefined : entry.reviewDecision === filters.review)) &&
    (filters.checks === undefined || entry.checksState === undefined || entry.checksState === filters.checks) &&
    (filters.labels === undefined || filters.labels.every(holds)) &&
    (filters.author === undefined || entry.author?.login.toLowerCase() === filters.author.replace(/^@/, '').toLowerCase())
  );
}

/** Authored first, then the ones waiting on your review, then everyone else's. Empty groups are left out. */
export function groupPullRequestsByInvolvement<Entry extends PullRequestRow>(
  entries: ReadonlyArray<Entry>, viewers: PullRequestViewers,
): ReadonlyArray<PullRequestGroup<Entry>> {
  const buckets: Record<'reviewRequested' | 'authored' | 'others', Entry[]> = {reviewRequested: [], authored: [], others: []};
  for (const entry of entries) {
    if (isAuthoredByViewer(entry, viewers)) buckets.authored.push(entry);
    else if (entry.viewerReviewRequested) buckets.reviewRequested.push(entry);
    else buckets.others.push(entry);
  }
  return (['authored', 'reviewRequested', 'others'] as const)
    .filter(key => buckets[key].length > 0)
    .map(key => ({key, label: GROUP_LABELS[key], entries: buckets[key]}));
}

/** The rows as the list shows them: one group per involvement when the involvement is All, else one titled group. */
export function pullRequestGroups<Entry extends PullRequestRow>(
  entries: ReadonlyArray<Entry>, viewers: PullRequestViewers, involvement: PullRequestInvolvement,
): ReadonlyArray<PullRequestGroup<Entry>> {
  if (involvement === 'all') return groupPullRequestsByInvolvement(entries, viewers);
  const key: PullRequestGroupKey = involvement === 'reviewing' ? 'reviewRequested' : involvement === 'authored' ? 'authored' : 'watching';
  return entries.length ? [{key, label: GROUP_LABELS[key], entries}] : [];
}

// ---------------------------------------------------------------------------
// Search ranking and sort

/** Host search also matches bodies and commits absent from visible row fields. */
export function scorePullRequestMatch(entry: PullRequestRow, query: string): number {
  const needle = foldSearch(query.trim());
  if (needle.length === 0) return 0;
  const number = needle.replace(/^#/u, '');
  if (String(entry.number) === number) return 100;
  const title = foldSearch(entry.title);
  const terms = needle.split(/\s+/u).filter(term => term.length > 0);
  if (title === needle) return 90;
  if (title.includes(needle)) return 80;
  if (terms.length > 1 && terms.every(term => title.includes(term))) return 70;
  if (foldSearch(entry.headBranch).includes(needle)) return 60;
  if (foldSearch(entry.author?.login ?? '').includes(needle)) return 50;
  if (foldSearch(entry.repository).includes(needle)) return 40;
  if (terms.some(term => title.includes(term))) return 30;
  return 10;
}
export const MATCHED_ELSEWHERE_SCORE = 10;

export function rankPullRequestMatches<Entry extends PullRequestRow>(entries: ReadonlyArray<Entry>, query: string): ReadonlyArray<Entry> {
  if (query.trim().length === 0) return entries;
  return entries
    .map(entry => ({entry, score: scorePullRequestMatch(entry, query), updated: toSortableTimestamp(entry.updatedAt)}))
    .sort((a, b) => b.score - a.score || compareUpdateTimestamps(a.updated, b.updated))
    .map(({entry}) => entry);
}

const measured = (entry: PullRequestRow) => entry.additions + entry.deletions > 0;

export function rankPullRequestsByMergeReadiness<Entry extends PullRequestRow>(entries: ReadonlyArray<Entry>): ReadonlyArray<Entry> {
  return entries
    .map(entry => ({entry, tier: pullRequestMergeReadinessTier(entry), measured: Number(measured(entry)), size: entry.additions + entry.deletions, updated: toSortableTimestamp(entry.updatedAt)}))
    .sort((left, right) => left.tier - right.tier || right.measured - left.measured || left.size - right.size || compareUpdateTimestamps(left.updated, right.updated))
    .map(({entry}) => entry);
}
function rankByTierThenRecency<Entry extends PullRequestRow>(entries: ReadonlyArray<Entry>, tier: (entry: Entry) => number): ReadonlyArray<Entry> {
  return entries
    .map(entry => ({entry, tier: tier(entry), updated: toSortableTimestamp(entry.updatedAt)}))
    .sort((left, right) => left.tier - right.tier || compareUpdateTimestamps(left.updated, right.updated))
    .map(({entry}) => entry);
}

/**
 * Sorting works within each group. Merge readiness and Blocked on me keep the host's order while searching, so the best
 * match stays on top. "Recently updated" is the host's own order. The rest sort the loaded rows by a value, rows
 * without one last.
 */
export function sortPullRequestGroups<Entry extends PullRequestRow>(
  groups: ReadonlyArray<PullRequestGroup<Entry>>, sort: PullRequestListSort, searchText: string, involvement: PullRequestInvolvement = 'all',
): ReadonlyArray<PullRequestGroup<Entry>> {
  const sortWithinGroups = (rank: (entries: ReadonlyArray<Entry>) => ReadonlyArray<Entry>) => groups.map(group => ({...group, entries: rank(group.entries)}));
  if (sort === 'ready') return searchText.trim().length === 0 ? sortWithinGroups(rankPullRequestsByMergeReadiness) : groups;
  if (sort === 'blocked') {
    if (searchText.trim().length > 0) return groups;
    const role = (key: PullRequestGroupKey) => key === 'others' || key === 'watching' ? involvement : key === 'authored' ? 'authored' : 'reviewing';
    return groups.map(group => {
      const groupRole = role(group.key);
      if (groupRole === 'all' || groupRole === 'watching') return group;
      const entries = groupRole === 'authored'
        ? rankByTierThenRecency(group.entries, pullRequestAuthorPriority)
        : rankByTierThenRecency(group.entries, entry => entry.state === 'open' ? 0 : 1);
      return {...group, entries};
    });
  }
  if (sort === 'updated') return groups;
  const byDate = sort === 'newest' || sort === 'oldest';
  const direction = sort === 'newest' || sort === 'largest' ? -1 : 1;
  return sortWithinGroups(entries => entries
    .map(entry => {
      const updated = toSortableTimestamp(entry.updatedAt);
      if (byDate) {
        const created = toSortableTimestamp(entry.createdAt);
        return {entry, known: Number(created !== null), value: created ?? 0, at: updated ?? created ?? 0};
      }
      return {entry, known: Number(measured(entry)), value: entry.additions + entry.deletions, at: updated ?? toSortableTimestamp(entry.createdAt) ?? 0};
    })
    .sort((left, right) => right.known - left.known || direction * (left.value - right.value) || right.at - left.at)
    .map(({entry}) => entry));
}

// ---------------------------------------------------------------------------
// Filter pickers

export function collectPullRequestListFacets(entries: ReadonlyArray<PullRequestRow>, state: PullRequestListState) {
  const authors = new Map<string, PullRequestAuthorFacet>();
  const labels = new Map<string, PullRequestLabelFacet>();
  const unique = new Map(entries.map(entry => [pullRequestEntryKey(entry), entry]));
  for (const entry of unique.values()) {
    const inState = state === 'all' || entry.state === state;
    if (entry.author !== null) {
      const key = normalize(entry.author.login);
      if (key !== null) {
        const held = authors.get(key);
        authors.set(key, {actor: held?.actor ?? entry.author, count: (held?.count ?? 0) + Number(inState), mergedCount: (held?.mergedCount ?? 0) + Number(entry.state === 'merged')});
      }
    }
    if (!inState) continue;
    for (const label of entry.labels) {
      const key = normalize(label.name);
      if (key === null) continue;
      const held = labels.get(key);
      labels.set(key, {...label, name: held?.name ?? label.name, color: held?.color ?? label.color, count: (held?.count ?? 0) + 1});
    }
  }
  return {
    authors: [...authors.values()].filter(author => author.count > 0)
      .sort((left, right) => right.mergedCount - left.mergedCount || right.count - left.count || left.actor.login.localeCompare(right.actor.login)),
    labels: [...labels.values()].sort((left, right) => right.count - left.count || left.name.localeCompare(right.name)),
  };
}

/** How many loaded matches come before the host's answers. */
const HOSTED_CHOICE_ROOM = 15;

/**
 * What the Author picker offers for `query`: the loaded rows that match keep their counts and lead, then whatever the
 * host found that no loaded row carries, so a name nobody has loaded yet is still one search away.
 */
export function pullRequestAuthorChoices(facets: ReadonlyArray<PullRequestAuthorFacet>, hosted: ReadonlyArray<PullRequestActor>, query: string): ReadonlyArray<PullRequestAuthorFacet> {
  const matches = filterQueryMatcher(query);
  const loaded = facets.filter(facet => matches(facet.actor.login) || matches(facet.actor.name ?? ''));
  const known = new Map(facets.map(facet => [normalize(facet.actor.login), facet]));
  const seen = new Set(loaded.map(facet => normalize(facet.actor.login)));
  const added: PullRequestAuthorFacet[] = [];
  for (const actor of hosted) {
    const key = normalize(actor.login);
    if (seen.has(key)) continue;
    seen.add(key);
    added.push(known.get(key) ?? {actor, count: 0, mergedCount: 0});
  }
  return [...loaded.slice(0, HOSTED_CHOICE_ROOM), ...added, ...loaded.slice(HOSTED_CHOICE_ROOM)];
}

export function pullRequestLabelChoices(facets: ReadonlyArray<PullRequestLabelFacet>, hosted: ReadonlyArray<PullRequestLabel>, query: string): ReadonlyArray<PullRequestLabelFacet> {
  const matches = filterQueryMatcher(query);
  const loaded = facets.filter(facet => matches(facet.name));
  const known = new Map(facets.map(facet => [normalize(facet.name), facet]));
  const seen = new Set(loaded.map(facet => normalize(facet.name)));
  const added: PullRequestLabelFacet[] = [];
  for (const label of hosted) {
    const key = normalize(label.name);
    if (seen.has(key) || !matches(label.name)) continue;
    seen.add(key);
    added.push(known.get(key) ?? {...label, count: 0});
  }
  return [...loaded, ...added];
}

/** The labels a filter names, as choices: a search that hides one keeps its colour and count. */
export function selectedPullRequestLabels(facets: ReadonlyArray<PullRequestLabelFacet>, hosted: ReadonlyArray<PullRequestLabel>, values: ReadonlyArray<string>): ReadonlyArray<PullRequestLabelFacet> {
  return values.map(name => {
    const key = normalize(name);
    return facets.find(facet => normalize(facet.name) === key) ?? {...(hosted.find(label => normalize(label.name) === key) ?? {name, color: null}), count: 0};
  });
}

// ---------------------------------------------------------------------------
// Keyboard

export interface ShortcutEventLike {readonly key: string; readonly metaKey: boolean; readonly ctrlKey: boolean; readonly altKey: boolean; readonly shiftKey: boolean; readonly code?: string}
/** ⌘F / Ctrl+F focuses the list's search. */
export function isPullRequestSearchShortcut(event: ShortcutEventLike): boolean {
  return (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && (event.key.toLowerCase() === 'f' || event.code === 'KeyF');
}

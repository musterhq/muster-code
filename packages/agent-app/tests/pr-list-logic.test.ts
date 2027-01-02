/** #1331: the Pull requests list's pure logic: the status word, grouping, each sort, the filters and saved views. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {PullRequestRow} from '../src/shared/domains/github-protocol.ts';
import {
  filterPullRequestsByInvolvement, groupPullRequestsByInvolvement, matchesPullRequestFilters, pullRequestGroups, pullRequestRowStatus, rankPullRequestMatches,
  sortPullRequestGroups, isPullRequestSearchShortcut, type PullRequestGroup,
} from '../src/renderer/components/pulls/pullRequestList.logic.ts';
import {pullRequestListPreferences, savedViewMatches, savedViewNameError, savedViewSelection} from '../src/renderer/components/pulls/pullRequestListPreferences.ts';

const row = (extra: Partial<PullRequestRow> = {}): PullRequestRow => ({
  folderId: 'f', host: 'github.com', repository: 'acme/widgets', number: 1, title: 'Add widget', url: 'https://github.com/acme/widgets/pull/1',
  state: 'open', isDraft: false, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-10T00:00:00Z', additions: 10, deletions: 2,
  author: {login: 'alice', avatarUrl: null}, labels: [], viewerReviewRequested: false, viewerDidAuthor: false, headBranch: 'feature/widget', baseBranch: 'main', ...extra,
});
const word = (extra: Partial<PullRequestRow>) => pullRequestRowStatus(row(extra))?.label ?? null;

// Spec: MUS-SPEC-08-1331F (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1331f)
test('#1331 the status word follows the priority: failing checks, conflicts, changes requested, draft, your review, running, review required, ready, passing', () => {
  // One case per branch.
  assert.equal(word({checksState: 'failing'}), 'Checks failing');
  assert.equal(word({mergeability: 'conflicting'}), 'Conflicts with main');
  assert.equal(word({mergeability: 'conflicting', baseBranch: ''}), 'Has conflicts');
  assert.equal(word({reviewDecision: 'changes-requested'}), 'Changes requested');
  assert.equal(word({isDraft: true}), 'Draft');
  assert.equal(word({viewerReviewRequested: true}), 'Your review');
  assert.equal(word({checksState: 'pending'}), 'Checks running');
  assert.equal(word({reviewDecision: 'review-required'}), 'Review required');
  assert.equal(word({reviewDecision: 'approved', checksState: 'passing'}), 'Ready to merge');
  assert.equal(word({reviewDecision: 'approved'}), 'Approved', 'approved with no checks reported says so, not “ready”');
  assert.equal(word({checksState: 'passing'}), 'Checks passing');
  assert.equal(word({}), null, 'nothing to say keeps the time-only layout');
  // The ties: the earlier rule wins.
  assert.equal(word({checksState: 'failing', mergeability: 'conflicting', reviewDecision: 'changes-requested', isDraft: true}), 'Checks failing');
  assert.equal(word({mergeability: 'conflicting', isDraft: true}), 'Conflicts with main', 'a draft’s conflict outranks the draft');
  assert.equal(word({reviewDecision: 'changes-requested', isDraft: true, viewerReviewRequested: true}), 'Changes requested');
  assert.equal(word({isDraft: true, viewerReviewRequested: true, checksState: 'pending'}), 'Draft');
  assert.equal(word({viewerReviewRequested: true, checksState: 'pending', reviewDecision: 'review-required'}), 'Your review');
  assert.equal(word({checksState: 'pending', reviewDecision: 'approved'}), 'Checks running', 'approved but still running is not ready');
  assert.equal(word({reviewDecision: 'review-required', checksState: 'passing'}), 'Review required');
  // Closed and merged pull requests have no status word.
  assert.equal(word({state: 'merged', checksState: 'failing'}), null);
  assert.equal(word({state: 'closed', mergeability: 'conflicting'}), null);
});

// Spec: MUS-SPEC-08-1331G (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1331g)
test('#1331 rows group as Authored, Review requested and Others; each sort orders within its group', () => {
  const mine = row({number: 1, viewerDidAuthor: true});
  const byLogin = row({number: 2, author: {login: 'Rev', avatarUrl: null}});
  const asked = row({number: 3, viewerReviewRequested: true});
  const other = row({number: 4});
  const groups = groupPullRequestsByInvolvement([other, asked, byLogin, mine], {'github.com': 'rev'});
  assert.deepEqual(groups.map(group => [group.label, group.entries.map(entry => entry.number)]), [['Authored', [2, 1]], ['Review requested', [3]], ['Others', [4]]],
    'authored by the viewer (flag or login, any case) comes first; empty groups are left out');
  assert.deepEqual(pullRequestGroups([asked], {}, 'reviewing').map(group => group.label), ['Review requested']);
  assert.deepEqual(pullRequestGroups([mine], {}, 'watching').map(group => group.label), ['Watching']);
  assert.deepEqual(pullRequestGroups([], {}, 'authored'), []);
  assert.deepEqual(filterPullRequestsByInvolvement([mine, asked, other], {}, 'watching', new Set(['acme/widgets#3'])).map(entry => entry.number), [3]);

  const one = (entries: PullRequestRow[]): PullRequestGroup[] => [{key: 'others', label: 'Others', entries}];
  const order = (groups: ReadonlyArray<PullRequestGroup>) => groups[0]!.entries.map(entry => entry.number);
  const ready = row({number: 10, reviewDecision: 'approved', checksState: 'passing', additions: 50, deletions: 50, updatedAt: '2026-12-01T00:00:00Z', createdAt: '2026-11-01T00:00:00Z'});
  const passing = row({number: 11, checksState: 'passing', additions: 1, deletions: 1, updatedAt: '2026-12-09T00:00:00Z', createdAt: '2026-12-05T00:00:00Z'});
  const draft = row({number: 12, isDraft: true, additions: 0, deletions: 0, updatedAt: '2026-12-08T00:00:00Z', createdAt: '2026-12-07T00:00:00Z'});
  const conflict = row({number: 13, mergeability: 'conflicting', additions: 500, deletions: 0, updatedAt: '2026-12-11T00:00:00Z', createdAt: '2026-10-01T00:00:00Z'});
  const changes = row({number: 14, reviewDecision: 'changes-requested', additions: 5, deletions: 5, updatedAt: '2026-12-12T00:00:00Z', createdAt: '2026-12-06T00:00:00Z'});
  const list = [draft, conflict, passing, changes, ready];
  assert.deepEqual(order(sortPullRequestGroups(one(list), 'ready', '')), [10, 11, 14, 12, 13], 'merge readiness: approved and passing, passing, the rest (measured first), conflicts last');
  assert.deepEqual(order(sortPullRequestGroups(one(list), 'ready', 'widget')), [12, 13, 11, 14, 10], 'while searching the host’s order stays');
  assert.deepEqual(order(sortPullRequestGroups(one(list), 'blocked', '', 'authored')), [13, 14, 12, 11, 10], 'blocked on me, as the author: conflicts, changes requested, drafts, waiting, ready');
  assert.deepEqual(order(sortPullRequestGroups([{key: 'reviewRequested', label: 'Review requested', entries: [row({number: 20, state: 'closed'}), row({number: 21, updatedAt: '2026-12-01T00:00:00Z'})]}], 'blocked', '')), [21, 20], 'as a reviewer: open first');
  assert.deepEqual(order(sortPullRequestGroups(one(list), 'blocked', '', 'all')), [12, 13, 11, 14, 10], 'Others under All have no role, so they keep the host’s order');
  assert.deepEqual(order(sortPullRequestGroups(one(list), 'updated', '')), [12, 13, 11, 14, 10], 'recently updated is the host’s own order');
  assert.deepEqual(order(sortPullRequestGroups(one(list), 'newest', '')), [12, 14, 11, 10, 13]);
  assert.deepEqual(order(sortPullRequestGroups(one(list), 'oldest', '')), [13, 10, 11, 14, 12]);
  assert.deepEqual(order(sortPullRequestGroups(one(list), 'largest', '')), [13, 10, 14, 11, 12], 'an unmeasured row goes last');
  assert.deepEqual(order(sortPullRequestGroups(one(list), 'smallest', '')), [11, 14, 10, 13, 12]);
  const found = [row({number: 5, title: 'Other'}), row({number: 6, title: 'Fix widget crash'}), row({number: 7, title: 'x'})];
  assert.equal(rankPullRequestMatches(found, '#7')[0]!.number, 7, 'a number match leads');
  assert.equal(rankPullRequestMatches(found, 'widget')[0]!.number, 6, 'then a title match');
});

// Spec: MUS-SPEC-08-1331H (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1331h)
test('#1331 the loaded rows are checked against the filters, and saved views compare and validate by their settings', () => {
  const labelled = row({labels: [{name: 'Bug', color: 'd73a4a'}], reviewDecision: 'approved', checksState: 'passing'});
  assert.equal(matchesPullRequestFilters(labelled, {labels: ['bug'], review: 'approved', checks: 'passing', author: '@Alice'}), true);
  assert.equal(matchesPullRequestFilters(labelled, {labels: ['bug', 'docs']}), false, 'every label named must be on the row');
  assert.equal(matchesPullRequestFilters(labelled, {draft: 'only'}), false);
  assert.equal(matchesPullRequestFilters(row(), {review: 'none'}), true);
  assert.equal(matchesPullRequestFilters(row(), {checks: 'failing'}), true, 'a row with no checks reported is not hidden by the checks filter');
  const preferences = pullRequestListPreferences({involvement: 'reviewing', state: 'merged', labels: ['b', 'a'], sort: 'ready', bogus: 1, review: 'nope'});
  assert.deepEqual(preferences, {involvement: 'reviewing', state: 'merged', labels: ['b', 'a']}, 'unknown values and the default sort are dropped');
  const view = {id: 'v', name: 'Mine', preferences: {involvement: 'reviewing' as const, state: 'merged' as const, labels: ['a', 'b']}};
  assert.equal(savedViewMatches(view, preferences), true, 'label order does not matter');
  assert.deepEqual(savedViewSelection([view], null, preferences), {view, modified: false});
  assert.deepEqual(savedViewSelection([view], 'v', {...preferences, q: 'crash'}), {view, modified: true});
  assert.equal(savedViewNameError(' ', [view]), 'Enter a name for this view.');
  assert.equal(savedViewNameError('mine', [view]), 'A view with this name already exists.');
  assert.equal(savedViewNameError('mine', [view], 'v'), null, 'renaming a view to its own name is fine');
  assert.equal(isPullRequestSearchShortcut({key: 'f', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false}), true);
  assert.equal(isPullRequestSearchShortcut({key: 'f', metaKey: true, ctrlKey: false, altKey: false, shiftKey: true}), false);
});

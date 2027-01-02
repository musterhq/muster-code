/** #1331 part 5 (spec group 1341): the Timeline's order, grouping, threads, outdated verdicts and event sentences. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {activitySentence, buildPullRequestTimeline, groupPullRequestTimelineConversations, newestCommitTime, reviewFreshness, visibleBody} from '../src/renderer/components/pulls/pullRequestTimeline.logic.ts';
import type {PullRequestActivityEvent} from '../src/shared/domains/github-protocol.ts';

const at = (minute: number) => `2027-01-01T10:${String(minute).padStart(2, '0')}:00Z`;
const alice = {login: 'alice', avatarUrl: null};
const activity = (id: string, kind: PullRequestActivityEvent['kind'], minute: number, extra: Partial<PullRequestActivityEvent> = {}): PullRequestActivityEvent => ({id, kind, actor: alice, createdAt: at(minute), detail: null, ...extra});

// Spec: MUS-SPEC-08-1341E (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1341e)
test('#1331 the Timeline lists every event newest first, folds plain comments into groups, heads each thread with its first comment and marks a verdict before the newest commit as outdated', () => {
  const events = buildPullRequestTimeline({
    pr: {author: 'octo', createdAt: at(0)},
    conversation: {
      comments: [{id: 1, author: 'bob', body: 'First question', createdAt: at(2), url: 'https://github.com/acme/widgets/pull/7#issuecomment-1'},
        {id: 2, author: 'carol', body: '<!-- bot bookkeeping -->', createdAt: at(3), url: ''},
        {id: 3, author: 'bob', body: 'Later note', createdAt: at(9), url: ''}],
      reviews: [{id: 10, author: 'rev', state: 'APPROVED', body: '', submittedAt: at(4)},
        {id: 11, author: 'rev', state: 'COMMENTED', body: '', submittedAt: at(5)},
        {id: 12, author: 'dave', state: 'COMMENTED', body: 'Small nit', submittedAt: at(10)},
        {id: 13, author: 'erin', state: 'CHANGES_REQUESTED', body: 'Needs a test', submittedAt: at(12)}],
    },
    threads: [{id: 'T1', path: 'src/widget.ts', line: 12, side: 'RIGHT', isResolved: false, isOutdated: false, viewerCanResolve: true, viewerCanUnresolve: false, viewerCanReply: true,
      comments: [{id: 'c2', databaseId: 2, author: 'bob', body: 'Reply', createdAt: at(7), url: ''}, {id: 'c1', databaseId: 1, author: 'rev', body: 'Why this?', createdAt: at(6), url: 'https://github.com/acme/widgets/pull/7#discussion_r1'}]}],
    activity: [activity('K1', 'commit', 1, {commit: {oid: 'aaa1111', headline: 'Add widget', authors: [alice], additions: 3, deletions: 1}}),
      activity('K2', 'commit', 8, {commit: {oid: 'bbb2222', headline: 'Fix nit', authors: [alice], additions: 1, deletions: 1}}),
      activity('L1', 'labeled', 11, {detail: 'bug'}), activity('M1', 'merged', 13)],
  });
  assert.deepEqual(events.map(event => event.id), ['aM1', 'r13', 'aL1', 'r12', 'c3', 'kbbb2222', 'tc1', 'r10', 'c2', 'c1', 'kaaa1111', 'opened'],
    'newest first; an empty COMMENTED review (line comments only) has no row of its own');
  assert.equal(events.find(event => event.id === 'c2')!.body, null, 'a body of only HTML comments is no body');
  const thread = events.find(event => event.id === 'tc1')!;
  assert.equal(thread.thread!.path, 'src/widget.ts');
  assert.deepEqual(thread.thread!.replies.map(reply => reply.body), ['Reply'], 'the earliest comment heads the thread; later ones are replies');
  const rows = groupPullRequestTimelineConversations(events);
  assert.deepEqual(rows.map(row => row.kind === 'comments' ? `group:${row.events.map(event => event.id).join(',')}` : row.event.id),
    ['aM1', 'r13', 'aL1', 'group:r12,c3', 'kbbb2222', 'tc1', 'r10', 'group:c2,c1', 'kaaa1111', 'opened'],
    'a comment review joins plain comments; a verdict, a thread, a commit or any event breaks the group');
  const newest = newestCommitTime(events);
  assert.equal(reviewFreshness(events.find(event => event.id === 'r10')!, newest), 'outdated', 'approved before the newest commit');
  assert.equal(reviewFreshness(events.find(event => event.id === 'r13')!, newest), 'current');
  const oldest = groupPullRequestTimelineConversations([...events].reverse());
  assert.equal(oldest[0]!.kind === 'event' && oldest[0]!.event.id, 'opened', 'Oldest first starts with the opening');
  assert.equal(visibleBody('\n\n    indented code\n'), '    indented code', 'leading spaces of the first line stay');
  // Only comments and whitespace is no body; the decision walks the text instead of stripping comments out of it.
  assert.equal(visibleBody('<!-- a -->\n  <!-- b -->  '), null);
  assert.equal(visibleBody('  <!-- never closed\nstill hidden'), null, 'an unterminated comment hides the rest');
  assert.equal(visibleBody('<!<!-- -->-- x -->'), '<!<!-- -->-- x -->', 'text around an inner comment is visible, and the body is returned as it was');
  assert.equal(visibleBody('<!-- <!-- nested --> tail -->'), '<!-- <!-- nested --> tail -->', 'the first --> closes the comment; what follows is visible');
  assert.equal(visibleBody('<!-- note --> Fixed by #2.'), '<!-- note --> Fixed by #2.');
  assert.equal(visibleBody('   \n '), null);
});

// Spec: MUS-SPEC-08-1341F (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1341f)
test('#1331 each activity event reads as a sentence after the actor’s name', () => {
  const sentences = ([
    ['labeled', {detail: 'bug'}], ['unlabeled', {detail: 'wip'}], ['assigned', {detail: 'bob'}], ['assigned', {detail: 'alice'}], ['unassigned', {detail: 'carol'}],
    ['review-requested', {detail: 'acme/core'}], ['review-request-removed', {detail: 'dave'}], ['renamed', {detail: 'New title'}], ['referenced', {detail: 'acme/widgets#11'}],
    ['force-pushed', {forcePush: {before: 'aaa1111bbbb', after: 'ccc3333dddd'}}], ['ready-for-review', {}], ['converted-to-draft', {}], ['labeled', {}],
  ] as const).map(([kind, extra], index) => activitySentence(activity(`E${index}`, kind, index, extra as Partial<PullRequestActivityEvent>)));
  assert.deepEqual(sentences, [
    'added the bug label', 'removed the wip label', 'assigned bob', 'self-assigned this', 'unassigned carol',
    'requested a review from acme/core', 'removed the review request for dave', 'renamed this to “New title”', 'referenced this from acme/widgets#11',
    'force-pushed from aaa1111 to ccc3333', 'marked this ready for review', 'converted this to a draft', 'added a label',
  ]);
});

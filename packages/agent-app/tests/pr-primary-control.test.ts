/** #1331: the pull request header's one primary control, and why a merge is blocked. Pure rules, no rendering.
 *  The order follows the original panel: merged/closed badge → Resolve conflicts → Ready for review → auto-merge armed →
 *  none → Auto-merge → Merge. Own PR vs someone else's differs only in what the viewer may do. */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  checksCaution, pullRequestChecksState, pullRequestMergeability, resolveMergeBlockedReason, resolvePullRequestMergeMethod, resolvePullRequestPrimaryControl,
  summarizeCheckCounts, summarizePullRequestChecks,
} from '../src/renderer/components/pulls/pullRequestDetail.logic.ts';

type Input = Parameters<typeof resolvePullRequestPrimaryControl>[0];
const clean: Input = {state: 'open', isDraft: false, mergeability: 'mergeable', checksState: 'passing', autoMergeEnabled: false,
  hasMergeMethod: true, canMerge: true, canMarkReady: true, canEnableAutoMerge: true};
/** Someone else's PR with write access, and your own PR on a repository you can't write to (you may still mark it ready). */
const viewers = {others: {}, own: {canMerge: false, canEnableAutoMerge: false}} satisfies Record<string, Partial<Input>>;

// Spec: MUS-SPEC-08-1332A (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1332a)
test('#1331 the primary control follows the original order for every state, for your own PR and someone else’s', () => {
  const rows: Array<[string, Partial<Input>, {others: ReturnType<typeof resolvePullRequestPrimaryControl>; own: ReturnType<typeof resolvePullRequestPrimaryControl>}]> = [
    ['merged', {state: 'merged', mergeability: 'conflicting', isDraft: true}, {others: 'merged', own: 'merged'}],
    ['closed', {state: 'closed', mergeability: 'conflicting'}, {others: 'closed', own: 'closed'}],
    ['conflicting beats draft and auto-merge', {mergeability: 'conflicting', isDraft: true, autoMergeEnabled: true}, {others: 'resolve', own: 'resolve'}],
    ['draft, may mark ready', {isDraft: true}, {others: 'ready', own: 'ready'}],
    ['draft, may not mark ready', {isDraft: true, canMarkReady: false}, {others: null, own: null}],
    ['auto-merge armed', {autoMergeEnabled: true, checksState: 'failing'}, {others: 'auto-merge-armed', own: 'auto-merge-armed'}],
    ['no merge method', {hasMergeMethod: false}, {others: null, own: null}],
    ['checks failing, auto-merge allowed', {checksState: 'failing'}, {others: 'enable-auto-merge', own: null}],
    ['checks running, auto-merge allowed', {checksState: 'pending'}, {others: 'enable-auto-merge', own: null}],
    ['checks failing, auto-merge not allowed', {checksState: 'failing', canEnableAutoMerge: false}, {others: 'merge', own: null}],
    ['checks failing, the host does not report auto-merge', {checksState: 'failing', autoMergeEnabled: undefined}, {others: 'merge', own: null}],
    ['no checks reported', {checksState: null}, {others: 'merge', own: null}],
    ['clean', {}, {others: 'merge', own: null}],
    ['mergeability still computing', {mergeability: 'unknown'}, {others: 'merge', own: null}],
  ];
  for (const [name, change, expected] of rows) {
    for (const who of ['others', 'own'] as const) {
      assert.equal(resolvePullRequestPrimaryControl({...clean, ...change, ...viewers[who]}), expected[who], `${name} (${who})`);
    }
  }
});

// Spec: MUS-SPEC-08-1332B (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1332b)
test('#1331 a blocked merge names its reason: the stale head first, then unresolved threads; other controls are never blocked', () => {
  assert.equal(resolveMergeBlockedReason({primaryAction: 'merge', staleHead: true, unresolvedThreadsBlockMerge: true}), 'Load the new commits first');
  assert.equal(resolveMergeBlockedReason({primaryAction: 'merge', staleHead: false, unresolvedThreadsBlockMerge: true}), 'Resolve all threads before merging');
  assert.equal(resolveMergeBlockedReason({primaryAction: 'merge', staleHead: false, unresolvedThreadsBlockMerge: false}), null);
  assert.equal(resolveMergeBlockedReason({primaryAction: 'enable-auto-merge', staleHead: true, unresolvedThreadsBlockMerge: false}), 'Load the new commits first');
  assert.equal(resolveMergeBlockedReason({primaryAction: 'enable-auto-merge', staleHead: false, unresolvedThreadsBlockMerge: true}), null, 'auto-merge waits for the threads by itself');
  for (const primaryAction of ['resolve', 'ready', 'auto-merge-armed', 'merged', 'closed', null] as const) {
    assert.equal(resolveMergeBlockedReason({primaryAction, staleHead: true, unresolvedThreadsBlockMerge: true}), null, String(primaryAction));
  }
  // The armed tooltip keeps the old confirm's sentence about checks.
  assert.equal(checksCaution({passed: 1, failed: 2, pending: 1, skipped: 0}), '2 checks are failing.');
  assert.equal(checksCaution({passed: 1, failed: 0, pending: 1, skipped: 0}), '1 check is still running.');
  assert.equal(checksCaution({passed: 3, failed: 0, pending: 0, skipped: 0}), null);
  // Reading the runtime's PR and checks.
  assert.equal(pullRequestMergeability({mergeable: false, mergeableState: 'clean'}), 'conflicting');
  assert.equal(pullRequestMergeability({mergeable: true, mergeableState: 'dirty'}), 'conflicting');
  assert.equal(pullRequestMergeability({mergeable: null, mergeableState: 'unknown'}), 'unknown');
  assert.equal(pullRequestMergeability({mergeable: true, mergeableState: 'blocked'}), 'mergeable');
  const check = (status: 'queued' | 'in_progress' | 'completed', conclusion: string | null) => ({status, conclusion});
  assert.equal(pullRequestChecksState([]), null);
  assert.equal(pullRequestChecksState([check('completed', 'success'), check('completed', 'cancelled')]), 'failing');
  assert.equal(pullRequestChecksState([check('completed', 'success'), check('in_progress', null)]), 'pending');
  assert.equal(pullRequestChecksState([check('completed', 'success'), check('completed', 'action_required')]), 'pending');
  assert.equal(pullRequestChecksState([check('completed', 'success'), check('completed', 'skipped')]), 'passing');
  assert.equal(summarizePullRequestChecks([check('completed', 'failure'), check('completed', 'success'), check('completed', 'success'), check('completed', 'success'), check('queued', null)]), '1 of 5 failing');
  assert.equal(summarizePullRequestChecks([check('completed', 'action_required'), check('completed', 'success')]), '1 check awaiting action');
  assert.equal(summarizePullRequestChecks([check('completed', 'success'), check('completed', 'success')]), 'All checks passed');
  assert.equal(summarizeCheckCounts({passed: 4, failed: 0, pending: 0, skipped: 0}), 'All checks passed');
  // The remembered merge method only if the repository still allows it.
  assert.equal(resolvePullRequestMergeMethod(['merge', 'squash'], null, undefined, 'squash'), 'squash');
  assert.equal(resolvePullRequestMergeMethod(['merge', 'squash'], null, undefined, 'rebase'), 'merge');
  assert.equal(resolvePullRequestMergeMethod(['squash', 'rebase'], 'rebase', undefined, 'squash'), 'rebase');
});

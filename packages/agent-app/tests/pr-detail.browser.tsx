/** Isolated review page (#1331): the real pull request detail view against a synthetic fake GitHub bridge, for light and
 *  dark screenshots of each state. `?theme=dark|light&state=open|own|draft|conflicts|behind|failing|merged|closed|blocked`;
 *  `state=page` shows it beside the Pull requests list (#1332), as a row opens it.
 *  No live data, no network; its behaviour runs in pr-detail-dom. */
import React from 'react';
import {createRoot} from 'react-dom/client';
import {applyThemeTokens, MUSTER_DARK, MUSTER_LIGHT} from '../src/shared/theme';
import '../src/renderer/styles.css';
import '../src/renderer/components/git-colors.css';
import '../src/renderer/components/tooltip.css';
const params = new URLSearchParams(location.search), dark = params.get('theme') === 'dark', state = params.get('state') ?? 'open';
document.documentElement.dataset.theme = dark ? 'dark' : 'light';
applyThemeTokens(document.documentElement, dark ? MUSTER_DARK : MUSTER_LIGHT);
localStorage.clear();

const own = state === 'own', draft = state === 'draft', conflicts = state === 'conflicts', behind = state === 'behind';
const failing = state === 'failing' || state === 'blocked', merged = state === 'merged', closed = state === 'closed';
const body = '## Why\n\nSquares every helper’s input and moves them behind one entry point. Callers keep their signatures.\n\n- `src/limits.ts` holds the bucket\n- the tests cover the empty and the largest input\n\n## How to test\n\nRun `npm test` and open the **Rate limits** panel.';
const pr = {
  number: 42, nodeId: 'PR_42', title: 'Add a token-bucket rate limiter to the API client', body, url: 'https://github.com/acme/widgets/pull/42',
  state: merged ? 'merged' : closed ? 'closed' : 'open', draft, author: own ? 'you' : 'sam', headRef: 'feature/rate-limiter', headSha: 'c0ffee1234567', baseRef: 'main',
  mergeable: conflicts ? false : true, mergeableState: conflicts ? 'dirty' : behind ? 'behind' : 'clean', additions: 640, deletions: 112, changedFiles: 14, commits: 6,
  requestedReviewers: own ? ['sam'] : ['kim'], labels: ['enhancement', 'api'], createdAt: new Date(Date.now() - 86_400_000).toISOString(), updatedAt: new Date(Date.now() - 13 * 60_000).toISOString(),
  headRepo: 'acme/widgets', autoMerge: null, behindBy: behind ? 3 : 0,
  viewerPermissions: {merge: true, write: true, triage: true}, capabilities: {mergeMethods: ['merge', 'squash', 'rebase'], autoMerge: false, updateBranch: true, deleteBranch: true},
};
const item = (id: string, name: string, conclusion: string | null) => ({id, name, kind: 'check', status: conclusion ? 'completed' : 'in_progress', conclusion, url: 'https://ci.example/run'});
const items = failing ? [item('1', 'build', 'failure'), item('2', 'unit tests', 'success'), item('3', 'lint', 'success'), item('4', 'e2e', 'success'), item('5', 'typecheck', 'success')]
  : [item('1', 'build', 'success'), item('2', 'unit tests', 'success'), item('3', 'lint', 'success'), item('4', 'e2e', 'success')];
const summary = {passed: items.filter(i => i.conclusion === 'success').length, failed: items.filter(i => i.conclusion === 'failure').length, pending: 0, skipped: 0};
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const listRow = (number: number, title: string, minutes: number, extra: Record<string, unknown> = {}) => ({folderId: 'f', host: 'github.com', repository: 'acme/widgets', number, title,
  url: `https://github.com/acme/widgets/pull/${number}`, state: 'open', isDraft: false, createdAt: ago(minutes + 600), updatedAt: ago(minutes), additions: 40 + number, deletions: number,
  author: {login: 'sam', avatarUrl: null}, labels: [], viewerReviewRequested: false, viewerDidAuthor: false, headBranch: `feature/${number}`, baseBranch: 'main', ...extra});
const rows = [
  listRow(42, pr.title, 13, {labels: [{name: 'enhancement', color: '1d76db'}], checksState: 'passing', reviewDecision: 'APPROVED'}),
  listRow(41, 'Fix crash when the config file is empty', 52, {checksState: 'failing', author: {login: 'kim', avatarUrl: null}}),
  listRow(40, 'Migrate settings storage to SQLite', 26, {isDraft: true}),
  listRow(38, 'Refactor session cache eviction', 40, {mergeable: 'CONFLICTING'}),
  listRow(37, 'Bump dependencies for December', 60, {viewerDidAuthor: true, author: {login: 'you', avatarUrl: null}}),
];
(window as any).muster = {host: 'web', subscribe: () => () => {}, async invoke(command: string, input: any) {
  if (command === 'github.pr.get') return input.number === 42 ? pr : {...pr, number: input.number, url: `https://github.com/acme/widgets/pull/${input.number}`, title: rows.find(r => r.number === input.number)?.title ?? pr.title};
  if (command === 'github.pr.search') return {rows, cursors: {}, errors: [], openOnly: [], viewers: {'github.com': 'you'}};
  if (command === 'github.repo.labels') return {labels: []};
  if (command === 'github.repo.authors') return {authors: []};
  if (command === 'github.repo') return {nameWithOwner: 'acme/widgets', url: 'https://github.com/acme/widgets', defaultBranch: 'main', mergeMethods: ['merge', 'squash', 'rebase'], viewerCanPush: true, forge: 'github', ...(input.viewer ? {viewerLogin: 'you'} : {})};
  if (command === 'github.pr.checks') return {headSha: pr.headSha, items, summary};
  if (command === 'github.pr.mergeRules') return {requiresConversationResolution: state === 'blocked', unresolvedThreads: state === 'blocked' ? 2 : 0, unresolvedThreadsBlockMerge: state === 'blocked'};
  if (command === 'github.pr.conversation') return {comments: [{id: 1, author: 'kim', body: 'Should the bucket size come from config?', createdAt: new Date(Date.now() - 25 * 60_000).toISOString(), url: ''}],
    reviews: own ? [] : [{id: 2, author: 'lee', state: 'APPROVED', body: 'Looks good once the last helper moves.', submittedAt: new Date(Date.now() - 10 * 60_000).toISOString()}]};
  if (command === 'github.pr.files') return {headSha: pr.headSha, items: [], truncated: false};
  if (command === 'github.pr.threads') return {items: []};
  if (command === 'github.pr.activity') return {events: [], truncated: false};
  if (command === 'ci.repair.list') return [];
  if (command === 'app.snapshot') return {version: 1, chats: [], folders: [{id: 'f', name: 'widgets', path: '/widgets'}], projects: [], activeChatId: null};
  return undefined;
}};
const {TipProvider} = await import('../src/renderer/components/Tooltip');
if (state === 'page') {
  const store = await import('../src/renderer/store');
  await store.boot();
  const {PullRequestsScreen} = await import('../src/renderer/components/pulls/PullRequestsPage');
  createRoot(document.getElementById('root')!).render(<TipProvider><div style={{height: '100vh'}}><PullRequestsScreen/></div></TipProvider>);
  for (let i = 0; i < 200 && !document.querySelector('.pulls-row-main'); i++) await new Promise(resolve => setTimeout(resolve, 50));
  Array.from(document.querySelectorAll<HTMLButtonElement>('.pulls-row-main')).find(button => button.textContent?.includes('#42'))?.click();
} else {
  const {PullRequestDetail} = await import('../src/renderer/components/pulls/PullRequestDetail');
  createRoot(document.getElementById('root')!).render(<TipProvider><div style={{height: '100vh', borderLeft: '1px solid var(--hairline)'}}>
    <PullRequestDetail folderId="f" number={42} context="page" onClose={() => undefined} onMaximize={() => undefined}/>
  </div></TipProvider>);
}
for (let i = 0; i < 200 && !document.querySelector('.prd-controls'); i++) await new Promise(resolve => setTimeout(resolve, 50));
await new Promise(resolve => setTimeout(resolve, 300));
(globalThis as any).testResult = {ok: !!document.querySelector('.prd-controls')};

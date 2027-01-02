/** #1331: the Issues screen's pure logic (groups, order, facets, event sentences, picker writes, state choices, saved views)
 *  and its entry points (sidebar screen, palette, chord). */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {IssueRow, IssueState} from '../src/shared/domains/github-protocol.ts';
import {collectIssueFacets, groupIssues, issueEventSentence, issueStateChoices, looseIssueErrors, pickerWrite, sortIssues, togglePick} from '../src/renderer/components/issues/issueList.logic.ts';
import {ISSUE_SAVED_VIEWS, issueListPreferences} from '../src/renderer/components/issues/issueListPreferences.ts';
import {savedViewMatchesOf, savedViewSelectionOf} from '../src/renderer/components/pulls/savedViews.ts';
import {GO_KEYS, CHEATSHEET} from '../src/renderer/shortcuts.ts';
import {COMMANDS} from '../src/renderer/commandPalette.ts';

const row = (number: number, extra: Partial<IssueRow> = {}): IssueRow => ({folderId: 'f', host: 'github.com', repository: 'acme/widgets', number, title: `Issue ${number}`, url: `https://github.com/acme/widgets/issues/${number}`,
  state: {category: 'open', name: 'Open'}, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-31T00:00:00Z', closedAt: null, author: {login: 'alice', avatarUrl: null}, assignees: [], labels: [], commentCount: 0, ...extra});

// Spec: MUS-SPEC-08-1340O (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1340o)
test('#1331 issues group per tracker in name order with their own errors and Load more; rows sort by the chosen time', () => {
  const rows = [row(1, {updatedAt: '2026-12-30T00:00:00Z', createdAt: '2026-12-10T00:00:00Z'}), row(2, {updatedAt: '2026-12-31T00:00:00Z', createdAt: '2026-12-01T00:00:00Z'}), row(3, {folderId: 'g', repository: 'acme/gadgets', updatedAt: ''})];
  const data = {
    rows, cursors: {'acme/widgets': 'c1'},
    errors: [{folderId: 'g', repository: 'acme/gadgets', message: 'Not found on GitHub, or this account can’t see it.'}, {folderId: 'x', message: 'This folder is not a repository.'}],
    trackers: [
      {tracker: 'gitlab' as const, host: 'gitlab.com', folderIds: ['l'], configured: false, detail: 'Issues on GitLab are not shown in Muster yet. Open the repository on GitLab to see them.'},
      {tracker: 'github' as const, host: 'github.com', folderIds: ['f', 'g'], configured: true},
    ],
  };
  const names = (id: string) => ({f: 'widgets', g: 'gadgets', x: 'notes'} as Record<string, string>)[id];
  const groups = groupIssues(data, 'updated', names);
  assert.deepEqual(groups.map(group => group.tracker.tracker), ['github', 'gitlab'], 'trackers in name order');
  assert.deepEqual(groups[0]!.rows.map(item => item.number), [2, 1, 3], 'recently updated first, a row without a time last');
  assert.deepEqual(groups[0]!.errors, [{label: 'acme/gadgets', message: 'Not found on GitHub, or this account can’t see it.'}]);
  assert.equal(groups[0]!.more, true); assert.equal(groups[1]!.more, false, 'a tracker that cannot be read has no more');
  assert.deepEqual(groups[1]!.rows, []);
  assert.deepEqual(looseIssueErrors(data, names), [{label: 'notes', message: 'This folder is not a repository.'}], 'an error no tracker claims is named by its folder');
  assert.deepEqual(sortIssues(rows, 'created').map(item => item.number), [1, 3, 2], 'Newest orders by when the issue was opened; a tie goes to the higher number');
  assert.deepEqual(groupIssues(data, 'updated', names, 'GitLab.com').map(group => group.tracker.host), ['gitlab.com'], 'the tracker menu keeps one host');
});

// Spec: MUS-SPEC-08-1340P (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1340p)
test('#1331 facets, event sentences, picker writes, state choices and saved views', () => {
  const facets = collectIssueFacets([
    row(1, {labels: [{name: 'bug', color: 'd73a4a'}], assignees: [{login: 'bob', avatarUrl: null}]}),
    row(2, {labels: [{name: 'Bug', color: 'd73a4a'}, {name: 'docs', color: null}], assignees: [{login: 'alice', avatarUrl: null}, {login: 'Bob', avatarUrl: null}]}),
  ]);
  assert.deepEqual(facets.labels.map(label => [label.name, label.count]), [['bug', 2], ['docs', 1]]);
  assert.deepEqual(facets.assignees.map(item => [item.actor.login, item.count]), [['bob', 2], ['alice', 1]]);
  assert.equal(issueEventSentence({kind: 'closed', detail: 'not planned'}), 'closed this as not planned');
  assert.equal(issueEventSentence({kind: 'closed', detail: null}), 'closed this');
  assert.equal(issueEventSentence({kind: 'labeled', detail: 'bug'}), 'added the bug label');
  assert.equal(issueEventSentence({kind: 'unassigned', detail: 'bob'}), 'unassigned bob');
  assert.equal(issueEventSentence({kind: 'renamed', detail: 'New'}), 'renamed this to “New”');
  assert.equal(issueEventSentence({kind: 'referenced', detail: 'acme/widgets#1'}), 'referenced this from acme/widgets#1');
  assert.deepEqual(togglePick(['bug'], 'Docs'), ['bug', 'Docs']);
  assert.deepEqual(togglePick(['bug', 'Docs'], 'docs'), ['bug']);
  assert.equal(pickerWrite(['bug', 'docs'], ['Docs', 'bug']), null, 'the same names in another order and case write nothing');
  assert.deepEqual(pickerWrite(['bug'], ['docs']), ['docs']);

  const states: IssueState[] = [{category: 'open', name: 'Open'}, {category: 'closed', name: 'Completed', closeReason: 'completed'}, {category: 'closed', name: 'Not planned', closeReason: 'not-planned'}, {category: 'closed', name: 'Duplicate', closeReason: 'duplicate'}];
  assert.deepEqual(issueStateChoices(states[0]!, states).map(choice => [choice.target, choice.label]), [['completed', 'Completed'], ['not-planned', 'Not planned'], ['duplicate', 'Duplicate']]);
  assert.deepEqual(issueStateChoices(states[2]!, states).map(choice => [choice.target, choice.label]), [['open', 'Reopen']]);

  assert.deepEqual(issueListPreferences({who: 'assigned', status: 'bogus', label: ['b', 'a', 3], order: 'oldest', q: '  words ', extra: 1}), {who: 'assigned', status: 'open', q: 'words', label: ['b', 'a']});
  const view = {id: 'v', name: 'Mine', preferences: issueListPreferences({who: 'assigned', status: 'open', label: ['a', 'b']})};
  assert.equal(savedViewMatchesOf(ISSUE_SAVED_VIEWS, view, issueListPreferences({who: 'assigned', status: 'open', label: ['b', 'a']})), true, 'label order does not matter');
  assert.deepEqual(savedViewSelectionOf(ISSUE_SAVED_VIEWS, [view], 'v', issueListPreferences({who: 'all', status: 'open'})).modified, true);
  assert.equal(ISSUE_SAVED_VIEWS.suggestedName(issueListPreferences({who: 'assigned', status: 'open'})), 'Issues Assigned to Me');
  assert.notEqual(ISSUE_SAVED_VIEWS.storageKey, 'muster.pulls.savedViews.v1', 'issue views are kept apart from pull request views');
});

// Spec: MUS-SPEC-08-1340Q (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1340q)
test('#1331 Go to Issues is in the palette and on g u, a chord no other screen uses', () => {
  assert.equal(GO_KEYS.u, 'go-issues');
  const actions = Object.values(GO_KEYS);
  assert.equal(new Set(actions).size, actions.length, 'each g chord goes to one place');
  assert.equal(GO_KEYS.i, 'go-inbox', 'Inbox keeps g i'); assert.equal(GO_KEYS.m, 'go-pulls', 'Pull requests keep g m');
  const command = COMMANDS.find(entry => entry.id === 'go-issues');
  assert.equal(command?.label, 'Go to Issues'); assert.equal(command?.shortcut, 'g u');
  const shortcuts = COMMANDS.filter(entry => entry.shortcut?.startsWith('g ')).map(entry => entry.shortcut);
  assert.equal(new Set(shortcuts).size, shortcuts.length, 'no two palette entries share a chord');
  assert.ok(CHEATSHEET.some(section => section.entries.some(entry => entry.label === 'Issues' && entry.keys.join(' ') === 'g u')), 'the shortcuts sheet lists it');
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';

const entry = readFileSync(new URL('../src/enterprise/entry.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/enterprise/MattermostTask.css', import.meta.url), 'utf8');

test('Mattermost task updates offer one review action only from the server record id', () => {
  assert.match(entry, /const bridge = active === 'Agent' && !!listedTitle\?\.startsWith\(bridgePrefix\)/);
  assert.match(entry, /row\.author !== 'Muster'/);
  assert.match(entry, /row\.record_type !== 'Task'/);
  assert.match(entry, /item\.id !== row\.record_id/);
  assert.match(entry, /const task = bridge && space \? taskReview\(row, item, account\.workspaces, space\) : undefined/);
  assert.match(entry, /\{task \? \([\s\S]*Review task[\s\S]*\) : \(\s*item && <FileCard item=\{item\} open=\{showPreview\} \/>/);
  assert.equal((entry.match(/Review task/g) || []).length, 1);
  assert.doesNotMatch(entry, /TASK-2026/);
});

test('Mattermost task transitions keep raw text and recheck the live record', () => {
  assert.match(entry, /\{bridge && row\.body && <div>\{row\.body\}<\/div>\}/);
  assert.match(entry, /found\[1\] !== found\[2\]/);
  assert.match(entry, /\{bridge && <span className="mm-source">Mattermost<\/span>\}/);
  assert.match(entry, /space\.record_types, review\]\)\}/);
  assert.match(entry, /title\.startsWith\(bridgePrefix\)\) \{\s*if \(preview\) setReview/);
  assert.match(css, /\.task-transition/);
});

test('bridged chats are read only and keep review controls', () => {
  assert.match(entry, /\{chat && !bridge && !archivedChat && \(\s*<form/);
  assert.match(entry, /Synced from Mattermost · Reply in the original thread/);
  assert.match(entry, /\{bridge && \(\s*<p className="mm-readonly"/);
});

test('cross-workspace review only opens a granted live workspace, read only, re-read each time', () => {
  assert.match(entry, /workspaces\.find\(\(w\) => w\.id === foreign && w\.id !== current\.id\)/);
  assert.match(entry, /if \(!target \|\| !canReadRecord\(target, 'Task'\)\) return undefined/);
  assert.match(entry, /account\.workspaces\.find\(\(w\) => w\.id === reviewScope && canReadRecord\(w, 'Task'\)\)/);
  assert.match(entry, /if \(reviewScope && !reviewSpace\) \{\s*setReviewScope\(undefined\);\s*setPreview\(undefined\)/);
  assert.match(entry, /<fieldset disabled className="review-scope"/);
  assert.match(entry, /agent: false,\s*documents: false,[\s\S]*record_types: \['Task'\]/);
  assert.match(entry, /key=\{JSON\.stringify\(\[scope, reviewSpace\.id, preview, reviewSpace\.record_types, review\]\)\}/);
  assert.match(entry, /setReviewScope\(task\.space\);\s*setReview\(\(n\) => n \+ 1\)/);
  assert.match(entry, /preview && space && !reviewScope && \(/);
});

test('session keeps review_workspace only as a bounded string on Task message rows', async () => {
  const { reviewScope } = await import('../src/main/enterprise/session.ts');
  const task = { record_type: 'Task', record_id: 'TASK-1', body: 'x' };
  assert.equal(reviewScope('messages', { review_workspace: 'Plant B' }, task).review_workspace, 'Plant B');
  assert.equal(reviewScope('messages', {}, task).review_workspace, '');
  assert.equal(reviewScope('messages', { review_workspace: 'x'.repeat(141) }, task).review_workspace, '');
  assert.equal(reviewScope('messages', { review_workspace: 7 }, task).review_workspace, '');
  assert.equal(reviewScope('messages', { review_workspace: 'a\nb' }, task).review_workspace, '');
  assert.equal(reviewScope('messages', { review_workspace: ' B' }, task).review_workspace, '');
  assert.equal(
    reviewScope('messages', { review_workspace: 'B' }, { ...task, record_type: 'Purchase Order' }).review_workspace,
    ''
  );
  assert.equal(reviewScope('messages', { review_workspace: 'B' }, { ...task, record_id: 'bad id' }).review_workspace, '');
  assert.equal('review_workspace' in reviewScope('chats', { review_workspace: 'B' }, task), false);
});

// #1224: agent-turn review baselines are pinned under refs/muster/baselines/ so `git gc` keeps them, the pins are
// released with the turn (past the 50 kept per chat, or when the chat is deleted), and a baseline Git already
// deleted reads as "expired", never as a raw git error or an empty diff.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, readdirSync, statSync, utimesSync, writeFileSync} from 'node:fs';
import {rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {BASELINE_REF_PREFIX, captureBaseline, ReviewBaselineStore, sweepBaselineRefs} from '../src/runtime/review-baseline.ts';
import {reviewChanges, reviewFileDiff} from '../src/runtime/review.ts';
import {REVIEW_BASELINE_EXPIRED} from '../src/shared/domains/review-protocol.ts';

const temp = () => mkdtempSync(join(tmpdir(), 'muster-baseline-gc-'));
const cleanup = (dir: string) => rm(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 200});
const run = (root: string, ...args: string[]) => execFileSync('git', args, {cwd: root, encoding: 'utf8', stdio: 'pipe'});

function repo(): string {
  const root = temp();
  run(root, 'init', '-q');
  for (const [key, value] of [['user.email', 't@example.com'], ['user.name', 'T'], ['commit.gpgsign', 'false'], ['gc.auto', '0']]) run(root, 'config', key, value);
  writeFileSync(join(root, 'app.ts'), 'export const a = 1;\n');
  run(root, 'add', '-A'); run(root, 'commit', '-q', '-m', 'init');
  // A dirty working tree: only then is the baseline tree unreachable from HEAD (the case gc deletes).
  writeFileSync(join(root, 'app.ts'), 'export const a = 2; // user edit\n');
  writeFileSync(join(root, 'notes.md'), 'untracked draft\n');
  return root;
}

/** Two weeks and a day pass for every loose object, as git's own clock sees it. */
function age(root: string): void {
  const old = new Date(Date.now() - 15 * 24 * 3600_000);
  const objects = join(root, '.git', 'objects');
  for (const dir of readdirSync(objects)) {
    const path = join(objects, dir);
    if (!/^[0-9a-f]{2}$/.test(dir) || !statSync(path).isDirectory()) continue;
    for (const file of readdirSync(path)) utimesSync(join(path, file), old, old);
  }
}
const gc = (root: string) => run(root, '-c', 'gc.pruneExpire=now', '-c', 'gc.reflogExpireUnreachable=now', 'gc', '--quiet', '--prune=now');
const exists = (root: string, sha: string) => { try { run(root, 'cat-file', '-e', `${sha}^{tree}`); return true; } catch { return false; } };
const pins = (root: string) => run(root, 'for-each-ref', '--format=%(refname)', BASELINE_REF_PREFIX).split('\n').filter(Boolean).sort();

// Spec: MUS-SPEC-08-1224A (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1224a)
test('a run baseline survives git gc --prune=now', async () => {
  const root = repo();
  try {
    const store = new ReviewBaselineStore(new DatabaseSync(':memory:'));
    const info = await captureBaseline(store, {runId: 'run-1', chatId: 'chat-1', folderId: 'f', cwd: root});
    assert.match(info.treeSha ?? '', /^[0-9a-f]{40}$/);
    // The agent edits after the snapshot.
    writeFileSync(join(root, 'app.ts'), 'export const a = 3; // agent edit\n');
    age(root); gc(root);
    assert.ok(exists(root, info.treeSha!), 'the baseline tree is still in the repository after gc');
    assert.deepEqual(pins(root), [`${BASELINE_REF_PREFIX}chat-1/run-1`], 'one pin per turn, under the Muster namespace');
    const turn = await reviewChanges(root, {runId: 'run-1'}, info.treeSha);
    assert.deepEqual(turn.files.map(file => `${file.status}:${file.path}`), ['modified:app.ts'], 'only the agent edit shows; the untracked draft is in the baseline');
    const diff = await reviewFileDiff(root, 'app.ts', {runId: 'run-1'}, info.treeSha);
    assert.equal(diff.before, 'export const a = 2; // user edit\n', 'the pre-turn content of an uncommitted file is still readable');
    assert.equal(run(root, 'log', '--all', '--format=%H').trim().split('\n').length, 1, 'the pin is a tree ref, so it adds no commits to the history');
  } finally { await cleanup(root); }
});

// Spec: MUS-SPEC-08-1224B (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1224b)
test('turns past the 50 kept per chat, a deleted chat and orphan pins release their refs', async () => {
  const root = repo();
  try {
    const db = new DatabaseSync(':memory:');
    const store = new ReviewBaselineStore(db);
    const t0 = Date.parse('2026-12-01T00:00:00.000Z');
    for (let index = 0; index < 52; index++) {
      writeFileSync(join(root, 'notes.md'), `draft ${index}\n`);
      await captureBaseline(store, {runId: `run-${index}`, chatId: 'chat-1', folderId: 'f', cwd: root, at: new Date(t0 + index * 1000).toISOString()});
    }
    await captureBaseline(store, {runId: 'other-run', chatId: 'chat-2', folderId: 'f', cwd: root});
    const chatOne = pins(root).filter(ref => ref.startsWith(`${BASELINE_REF_PREFIX}chat-1/`));
    assert.equal(chatOne.length, 50, 'the pins are bounded like the rows: 50 per chat');
    assert.ok(!chatOne.includes(`${BASELINE_REF_PREFIX}chat-1/run-0`) && !chatOne.includes(`${BASELINE_REF_PREFIX}chat-1/run-1`), 'the two oldest turns lost their pins');
    assert.equal(store.list('chat-1').length, 50);

    // Deleting the chat through the review domain's chat-removal hook drops all of its pins.
    const {createReviewDomain} = await import('../src/runtime/domains/review.ts');
    let removal: ((event: {chat: {id: string}; kind: 'delete' | 'archive'}) => Promise<void>) | undefined;
    createReviewDomain({db: () => db, hooks: {onRunStarted: () => () => undefined, onChatRemoval: (fn: typeof removal) => { removal = fn; return () => undefined; }}, store: {snapshot: () => ({folders: []})}} as never);
    await removal!({chat: {id: 'chat-1'}, kind: 'archive'});
    assert.equal(pins(root).filter(ref => ref.includes('/chat-1/')).length, 50, 'archiving keeps them: an archived chat can come back');
    await removal!({chat: {id: 'chat-1'}, kind: 'delete'});
    assert.deepEqual(pins(root), [`${BASELINE_REF_PREFIX}chat-2/other-run`], 'deleting the chat releases its pins and leaves other chats alone');

    // A pin left behind (a crash between the ref write and the row) is swept; a chat this profile never saw is not its to sweep.
    const tree = store.get('other-run')!.treeSha!;
    run(root, 'update-ref', `${BASELINE_REF_PREFIX}chat-2/lost`, tree);
    run(root, 'update-ref', `${BASELINE_REF_PREFIX}another-profile/run`, tree);
    await sweepBaselineRefs(store);
    assert.deepEqual(pins(root), [`${BASELINE_REF_PREFIX}another-profile/run`, `${BASELINE_REF_PREFIX}chat-2/other-run`], 'only the orphan of a known chat is removed');
  } finally { await cleanup(root); }
});

// Spec: MUS-SPEC-08-1224C (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1224c)
test('a baseline git already deleted reads as expired, not as a raw git error or an empty diff', async () => {
  const root = repo();
  try {
    const db = new DatabaseSync(':memory:');
    const store = new ReviewBaselineStore(db);
    const info = await captureBaseline(store, {runId: 'run-1', chatId: 'chat-1', folderId: 'f', cwd: root});
    writeFileSync(join(root, 'app.ts'), 'export const a = 3; // agent edit\n');
    // A baseline taken before pins existed: no ref, so gc deletes it.
    for (const ref of pins(root)) run(root, 'update-ref', '-d', ref);
    age(root); gc(root);
    assert.equal(exists(root, info.treeSha!), false, 'precondition: gc deleted the unpinned baseline');
    const {createReviewDomain} = await import('../src/runtime/domains/review.ts');
    const folder = {id: 'f', name: 'F', path: root};
    const domain = createReviewDomain({db: () => db, hooks: {onRunStarted: () => () => undefined}, store: {snapshot: () => ({folders: [folder]})}, folderFor: () => folder, emit: () => undefined} as never);
    const changes = domain.handlers['review.changes'] as (input: Record<string, unknown>) => Promise<unknown>;
    const fileDiff = domain.handlers['review.fileDiff'] as (input: Record<string, unknown>) => Promise<unknown>;
    await assert.rejects(changes({folderId: 'f', baseline: {runId: 'run-1'}}), (error: Error) => { assert.equal(error.message, REVIEW_BASELINE_EXPIRED); return true; });
    await assert.rejects(fileDiff({folderId: 'f', path: 'app.ts', baseline: {runId: 'run-1'}}), (error: Error) => { assert.equal(error.message, REVIEW_BASELINE_EXPIRED); return true; });
  } finally { await cleanup(root); }
});

// Pre-run review baselines (Cursor's "Last agent turn"). Before an agent turn
// starts, the folder's tracked and untracked (non-ignored) files are written
// to a Git tree through a throwaway copy of the index, so the user's real
// index, stash and refs are never touched. The tree id is recorded per run;
// review.ts diffs it against a fresh snapshot of the working tree. Non-Git
// folders record a row with no tree and the reason, so the UI can say so.
//
// Nothing else points at that tree, so `git gc` would delete it (and the blobs
// of uncommitted and untracked files in it) after `gc.pruneExpire`, two weeks
// by default (#1224). Each tree is therefore pinned by a ref straight to it,
// refs/muster/baselines/<chat>/<run>: no commit, no reflog, nothing in
// `git log --all`. A pin is released with its turn: when the turn falls out of
// the 50 kept per chat, when the chat is deleted, and by a sweep for pins whose
// row is gone (a crash between the two writes). The row is written before the
// ref and deleted before it, so a ref without a row is always an orphan.
import { createHash, randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { ReviewBaselineInfo, ReviewMark, ReviewMarkState } from "../shared/domains/review-protocol.ts";
import { git } from "./review.ts";

/** The empty tree: the baseline side of an unborn repository. */
export const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
/** Run hooks are bounded at 5 s; stay inside that so a slow snapshot is recorded as missing, never taken after the agent starts writing. */
export const SNAPSHOT_TIMEOUT_MS = 4000;
const KEEP_PER_CHAT = 50;
/** Where the turn snapshots are pinned. */
export const BASELINE_REF_PREFIX = "refs/muster/baselines/";

export async function isGitWorkTree(root: string, timeoutMs?: number): Promise<boolean> {
  const inside = await git(root, ["rev-parse", "--is-inside-work-tree"], timeoutMs ? { timeoutMs } : {});
  return inside.ok && inside.stdout.toString("utf8").trim() === "true";
}

/** Untracked files larger than this, or past the total budget, stay out of snapshots so a stray data dump never lands in .git/objects. */
export const UNTRACKED_FILE_LIMIT = 4 * 1024 * 1024;
const UNTRACKED_TOTAL_LIMIT = 64 * 1024 * 1024;
const UNTRACKED_COUNT_LIMIT = 5000;

/**
 * Write the working tree (tracked changes plus bounded untracked, non-ignored
 * files) as a tree object and return its id. The real index is copied first so
 * `add -u` only has to look at already-tracked paths (including anything
 * staged but not yet committed) rather than walking the whole tree; its cached
 * per-entry stat data is then dropped (see the racy-git note below) so every
 * tracked path is still re-hashed from its actual current content.
 */
export async function snapshotTree(root: string, timeoutMs = SNAPSHOT_TIMEOUT_MS): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  const left = () => Math.max(1, deadline - Date.now());
  const timedOut = () => new Error("The working tree snapshot timed out.");
  const indexPath = await git(root, ["rev-parse", "--git-path", "index"], { timeoutMs: left() });
  if (!indexPath.ok) throw new Error(indexPath.stderr || "Not a Git repository.");
  const raw = indexPath.stdout.toString("utf8").trim();
  const temp = join(tmpdir(), `muster-review-${randomUUID()}.index`);
  try {
    const copied = await fs.copyFile(isAbsolute(raw) ? raw : join(root, raw), temp).then(() => true, error => { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; return false; });
    const env = { GIT_INDEX_FILE: temp };
    // Racy git: the copied index carries each entry's cached (mtime, size) from
    // whenever it was last written (e.g. a commit moments ago). `add -u` below
    // trusts that cache -- skips re-hashing -- when a file's current stat still
    // matches it. A file rewritten again within the same filesystem-timestamp
    // second as that cache (same size too, so even the cheap check can't tell)
    // can then read back as "unchanged" even though its content differs: a
    // textbook racy-git false negative, and flaky by construction since it only
    // bites when two writes land in the same clock tick. Rather than lean on
    // git's own (version-dependent, easy to get backwards) racy-timestamp
    // handling, drop the cached stat entirely: write the copied index out as a
    // tree and read that tree straight back in. `read-tree` populates entries
    // with no stat cache at all, so every entry is a guaranteed mismatch against
    // its real file below, forcing `add -u` to re-hash from actual content --
    // correct every time, independent of timing -- while the tree write/read
    // round trip (not HEAD) keeps whatever was already staged, including a file
    // added to the index but not yet committed.
    if (copied) {
      const flattened = await git(root, ["write-tree"], { env, timeoutMs: left() });
      if (flattened.ok) await git(root, ["read-tree", flattened.stdout.toString("utf8").trim()], { env, timeoutMs: left() });
    }
    const [tracked, others] = await Promise.all([
      git(root, ["add", "-u", "--ignore-errors"], { env, timeoutMs: left() }),
      git(root, ["ls-files", "-z", "--others", "--exclude-standard", "--"], { timeoutMs: left() }),
    ]);
    if (Date.now() >= deadline || (!tracked.ok && /timed out|SIGKILL/i.test(tracked.stderr))) throw timedOut();
    const candidates = others.ok ? nulFields(others.stdout).slice(0, UNTRACKED_COUNT_LIMIT) : [];
    const include: string[] = [];
    let total = 0;
    for (let start = 0; start < candidates.length; start += 64) {
      const sizes = await Promise.all(candidates.slice(start, start + 64).map(path => fs.lstat(join(root, path)).then(stat => stat.isFile() || stat.isSymbolicLink() ? stat.size : -1, () => -1)));
      sizes.forEach((size, offset) => { if (size >= 0 && size <= UNTRACKED_FILE_LIMIT && total + size <= UNTRACKED_TOTAL_LIMIT) { total += size; include.push(candidates[start + offset]); } });
    }
    if (include.length) {
      const added = await git(root, ["add", "--ignore-errors", "--pathspec-from-file=-", "--pathspec-file-nul"], { env, input: include.join("\0"), timeoutMs: left() });
      if (!added.ok && Date.now() >= deadline) throw timedOut();
    }
    const tree = await git(root, ["write-tree"], { env, timeoutMs: left() });
    if (!tree.ok) throw Date.now() >= deadline ? timedOut() : new Error(tree.stderr || "Git could not write the snapshot.");
    return tree.stdout.toString("utf8").trim();
  } finally {
    await fs.rm(temp, { force: true });
    await fs.rm(`${temp}.lock`, { force: true });
  }
}

function nulFields(stdout: Buffer): string[] {
  return stdout.toString("utf8").split("\0").filter(Boolean);
}

/** The real index as a tree (for the staged/unstaged baselines), written through a copy so a held index.lock never blocks review. */
export async function indexTree(root: string): Promise<string> {
  const indexPath = await git(root, ["rev-parse", "--git-path", "index"]);
  if (!indexPath.ok) throw new Error(indexPath.stderr || "Not a Git repository.");
  const raw = indexPath.stdout.toString("utf8").trim();
  const temp = join(tmpdir(), `muster-review-${randomUUID()}.index`);
  try {
    const copied = await fs.copyFile(isAbsolute(raw) ? raw : join(root, raw), temp).then(() => true, error => { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; });
    if (!copied) return EMPTY_TREE;
    const tree = await git(root, ["write-tree"], { env: { GIT_INDEX_FILE: temp } });
    if (!tree.ok) throw new Error(/unmerged/i.test(tree.stderr) ? "Resolve merge conflicts to review staged changes." : tree.stderr || "Git could not read the index.");
    return tree.stdout.toString("utf8").trim();
  } finally { await fs.rm(temp, { force: true }); }
}

interface BaselineRow { run_id: string; chat_id: string; folder_id: string | null; tree_sha: string | null; created_at: string; reason: string | null }
interface PinRow { run_id: string; chat_id: string; git_dir: string; ref: string }
interface MarkRow { run_id: string; path: string; hunk_id: string; state: string; updated_at: string }

/** Baselines and Keep/Undo marks in the app database. */
export class ReviewBaselineStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`CREATE TABLE IF NOT EXISTS review_baselines (run_id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, folder_id TEXT, tree_sha TEXT, created_at TEXT NOT NULL, reason TEXT);
      CREATE INDEX IF NOT EXISTS review_baselines_chat ON review_baselines(chat_id, created_at);
      CREATE TABLE IF NOT EXISTS review_marks (run_id TEXT NOT NULL, path TEXT NOT NULL, hunk_id TEXT NOT NULL, state TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (run_id, path, hunk_id));
      CREATE TABLE IF NOT EXISTS review_baseline_pins (run_id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, git_dir TEXT NOT NULL, ref TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS review_baseline_pins_chat ON review_baseline_pins(chat_id)`);
  }

  /** Pins whose turn row was trimmed, waiting for their refs to be deleted (see releasePins). */
  private released: PinRow[] = [];

  record(info: Omit<ReviewBaselineInfo, "at"> & { at?: string }): ReviewBaselineInfo {
    const at = info.at ?? new Date().toISOString();
    this.db.prepare("INSERT OR REPLACE INTO review_baselines (run_id, chat_id, folder_id, tree_sha, created_at, reason) VALUES (?, ?, ?, ?, ?, ?)")
      .run(info.runId, info.chatId, info.folderId, info.treeSha, at, info.reason ?? null);
    const stale = this.db.prepare("SELECT run_id FROM review_baselines WHERE chat_id = ? ORDER BY created_at DESC LIMIT -1 OFFSET ?").all(info.chatId, KEEP_PER_CHAT) as { run_id: string }[];
    for (const row of stale) {
      this.db.prepare("DELETE FROM review_baselines WHERE run_id = ?").run(row.run_id);
      this.db.prepare("DELETE FROM review_marks WHERE run_id = ?").run(row.run_id);
      this.released.push(...this.db.prepare("DELETE FROM review_baseline_pins WHERE run_id = ? RETURNING *").all(row.run_id) as unknown as PinRow[]);
    }
    return { runId: info.runId, chatId: info.chatId, folderId: info.folderId, treeSha: info.treeSha, at, ...(info.reason ? { reason: info.reason } : {}) };
  }

  /** Remember the ref that pins a turn's tree. */
  pin(row: PinRow): void {
    this.db.prepare("INSERT OR REPLACE INTO review_baseline_pins (run_id, chat_id, git_dir, ref) VALUES (?, ?, ?, ?)").run(row.run_id, row.chat_id, row.git_dir, row.ref);
  }

  unpin(runId: string): void {
    this.db.prepare("DELETE FROM review_baseline_pins WHERE run_id = ?").run(runId);
  }

  /** The pins of trimmed turns, handed over once so their refs can be deleted. */
  takeReleased(): PinRow[] {
    const out = this.released;
    this.released = [];
    return out;
  }

  /** Forget every pin of a chat and return them, so their refs can be deleted. */
  releaseChat(chatId: string): PinRow[] {
    return this.db.prepare("DELETE FROM review_baseline_pins WHERE chat_id = ? RETURNING *").all(chatId) as unknown as PinRow[];
  }

  /** Every pin this database knows, for the orphan sweep. */
  pins(): PinRow[] {
    return this.db.prepare("SELECT * FROM review_baseline_pins").all() as unknown as PinRow[];
  }

  /** Chats this database has taken baselines for: only their refs are ever swept, so another profile's pins in the same repository stay. */
  chats(): Set<string> {
    const rows = this.db.prepare("SELECT chat_id FROM review_baselines UNION SELECT chat_id FROM review_baseline_pins").all() as { chat_id: string }[];
    return new Set(rows.map(row => row.chat_id));
  }

  /** Oldest first, so the last entry is the latest turn. */
  list(chatId: string): ReviewBaselineInfo[] {
    return (this.db.prepare("SELECT * FROM review_baselines WHERE chat_id = ? ORDER BY created_at, rowid").all(chatId) as unknown as BaselineRow[]).map(toInfo);
  }

  get(runId: string): ReviewBaselineInfo | undefined {
    const row = this.db.prepare("SELECT * FROM review_baselines WHERE run_id = ?").get(runId) as unknown as BaselineRow | undefined;
    return row ? toInfo(row) : undefined;
  }

  marks(runId: string): ReviewMark[] {
    return (this.db.prepare("SELECT * FROM review_marks WHERE run_id = ? ORDER BY updated_at").all(runId) as unknown as MarkRow[])
      .map(row => ({ runId: row.run_id, path: row.path, hunkId: row.hunk_id, state: row.state as ReviewMarkState, at: row.updated_at }));
  }

  mark(runId: string, path: string, hunkIds: readonly string[], state: ReviewMarkState): void {
    const at = new Date().toISOString();
    const statement = this.db.prepare("INSERT INTO review_marks (run_id, path, hunk_id, state, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(run_id, path, hunk_id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at");
    for (const hunkId of hunkIds) statement.run(runId, path, hunkId, state, at);
  }
}

function toInfo(row: BaselineRow): ReviewBaselineInfo {
  return { runId: row.run_id, chatId: row.chat_id, folderId: row.folder_id, treeSha: row.tree_sha, at: row.created_at, ...(row.reason ? { reason: row.reason } : {}) };
}

/** Take a run's baseline: a tree for Git folders, otherwise a row that says why there is none. Never throws. */
export async function captureBaseline(store: ReviewBaselineStore, run: { runId: string; chatId: string; folderId: string | null; cwd: string; startedAt?: number; at?: string }): Promise<ReviewBaselineInfo> {
  const base = { runId: run.runId, chatId: run.chatId, folderId: run.folderId, ...(run.at ? { at: run.at } : {}) };
  // One budget for the whole capture, so a slow repository check cannot push the snapshot past the point the agent starts writing.
  const deadline = (run.startedAt ?? Date.now()) + SNAPSHOT_TIMEOUT_MS;
  let info: ReviewBaselineInfo;
  try {
    if (!(await isGitWorkTree(run.cwd, Math.max(1, deadline - Date.now())))) info = store.record({ ...base, treeSha: null, reason: Date.now() >= deadline ? "The working tree snapshot timed out." : "This folder is not a Git repository, so agent turns have no review baseline." });
    else {
      const left = deadline - Date.now();
      if (left <= 0) throw new Error("The working tree snapshot timed out.");
      info = store.record({ ...base, treeSha: await snapshotTree(run.cwd, left) });
    }
  } catch (error) {
    info = store.record({ ...base, treeSha: null, reason: error instanceof Error ? error.message : String(error) });
  }
  // After the row: the agent may already be writing, and the tree is taken. A failed pin only means the old behaviour.
  if (info.treeSha) await pinBaseline(store, info, run.cwd).catch(() => undefined);
  await releasePins(store.takeReleased()).catch(() => undefined);
  return info;
}

/** A ref name segment for an id: the id itself when Git accepts it, otherwise a stable hash of it. */
function refSegment(id: string): string {
  return /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,127}$/.test(id) && !id.includes("..") && !id.endsWith(".lock") && !id.endsWith(".") ? id : `h-${createHash("sha256").update(id).digest("hex").slice(0, 32)}`;
}

async function pinBaseline(store: ReviewBaselineStore, info: ReviewBaselineInfo, cwd: string): Promise<void> {
  const dir = await git(cwd, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (!dir.ok) return;
  const gitDir = dir.stdout.toString("utf8").trim();
  const ref = `${BASELINE_REF_PREFIX}${refSegment(info.chatId)}/${refSegment(info.runId)}`;
  // The row goes first: a ref with no row is an orphan to the sweep, and a turn being pinned right now must not look like one.
  store.pin({ run_id: info.runId, chat_id: info.chatId, git_dir: gitDir, ref });
  if (!(await git(cwd, ["update-ref", "--no-deref", ref, info.treeSha!])).ok) store.unpin(info.runId);
}

/** Delete pin refs, one `update-ref --stdin` per repository. A repository that is gone has nothing left to pin. */
async function releasePins(rows: readonly PinRow[]): Promise<void> {
  const byDir = new Map<string, string[]>();
  for (const row of rows) if (row.ref.startsWith(BASELINE_REF_PREFIX)) byDir.set(row.git_dir, [...(byDir.get(row.git_dir) ?? []), row.ref]);
  await Promise.all([...byDir].map(([gitDir, refs]) => deleteRefs(gitDir, refs)));
}

async function deleteRefs(gitDir: string, refs: readonly string[]): Promise<void> {
  if (!refs.length) return;
  await git(gitDir, ["update-ref", "--no-deref", "--stdin"], { env: { GIT_DIR: gitDir }, input: refs.map(ref => `delete ${ref}\n`).join("") });
}

/** Release every pin of a deleted chat. Never throws. */
export async function releaseChatBaselines(store: ReviewBaselineStore, chatId: string): Promise<void> {
  try { await releasePins(store.releaseChat(chatId)); } catch { /* a leftover pin is swept later */ }
}

/**
 * Delete pins with no row behind them, in the repositories this database has pinned in. Only refs under a chat this
 * database knows are touched, so another Muster profile using the same repository keeps its pins. Never throws.
 */
export async function sweepBaselineRefs(store: ReviewBaselineStore): Promise<void> {
  try {
    const pins = store.pins();
    const kept = new Set(pins.map(row => `${row.git_dir}\0${row.ref}`));
    const owned = new Set([...store.chats()].map(refSegment));
    for (const gitDir of new Set(pins.map(row => row.git_dir))) {
      const listed = await git(gitDir, ["for-each-ref", "--format=%(refname)", BASELINE_REF_PREFIX], { env: { GIT_DIR: gitDir } });
      if (!listed.ok) continue;
      const orphans = listed.stdout.toString("utf8").split("\n").filter(ref => ref && !kept.has(`${gitDir}\0${ref}`) && owned.has(ref.slice(BASELINE_REF_PREFIX.length).split("/")[0]));
      await deleteRefs(gitDir, orphans);
    }
  } catch { /* the sweep is housekeeping */ }
}

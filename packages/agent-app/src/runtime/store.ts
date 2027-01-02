/**
 * Durable agent state on node:sqlite (WAL). Every mutation is transactional;
 * the send receipt is persisted BEFORE any model call so a crashed process
 * never double-dispatches a requestId.
 */
import {hasLiterals, redactLiterals, redactLiteralsDeep} from './literal-redaction.ts';
import {hasKnownSecrets, redactKnownSecrets, redactKnownSecretsDeep} from './secret-registry.ts';
import { DatabaseSync } from 'node:sqlite';
import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { canonicalFolderKey, canonicalFolderPath, mergeDuplicateFolders, pendingFolderAliases, recordFolderAliases, clearFolderAliases } from './folder-merge.ts';
import { runSchemaMigrations, type MigrationResult, type SchemaMigration } from './schema-migrations.ts';
import { createHash, randomUUID } from 'node:crypto';
import { DEFAULT_CHAT_TITLE, generateChatTitle } from './chat-title.ts';
import { isMusterReport, MUSTER_REPORT_ORIGIN } from '../shared/domains/waits-protocol.ts';
import { shellPatchChanges } from './shell-patch.ts';
import { ChatLinks } from './chat-links.ts';
import type { TimelineDigest, TimelineSnapshot, Chat, ChatRecovery, ChatTitleSource, ChatStatus, ContextTelemetry, Folder, Project, QueuedMessage, Snapshot, TimelineItem } from '../shared/protocol.ts';

/** Transcripts of subagents that run inside a CLI provider (Claude Code Task/Agent): rows keyed by the child thread id, never mixed into the parent timeline. */
const SUBAGENT_ITEMS_SQL = `
CREATE TABLE IF NOT EXISTS subagent_items (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, thread_id TEXT NOT NULL, id TEXT NOT NULL,
  kind TEXT NOT NULL, text TEXT NOT NULL, status TEXT, created_at TEXT NOT NULL, data TEXT,
  UNIQUE (chat_id, id));
CREATE INDEX IF NOT EXISTS subagent_items_thread ON subagent_items (chat_id, thread_id, seq);`;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS folders (
  id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, name TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, goal TEXT NOT NULL, folder_ids TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS chats (
  id TEXT PRIMARY KEY, folder_id TEXT, project_id TEXT, title TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0, pin_order INTEGER, archived INTEGER NOT NULL DEFAULT 0,
  draft TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'idle',
  updated_at TEXT NOT NULL, provider_thread_id TEXT, model TEXT NOT NULL, assistant_avatar TEXT,
  mode TEXT NOT NULL DEFAULT 'agent', error TEXT, provider_turn_id TEXT, recovery TEXT, permission_mode TEXT, provider_id TEXT NOT NULL DEFAULT '', provider_binding_id TEXT, provider_thread_provider_id TEXT, provider_thread_binding_id TEXT);
CREATE TABLE IF NOT EXISTS timeline (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, chat_id TEXT NOT NULL,
  kind TEXT NOT NULL, text TEXT NOT NULL, status TEXT, created_at TEXT NOT NULL, data TEXT);
CREATE INDEX IF NOT EXISTS timeline_chat ON timeline (chat_id, seq);
CREATE TABLE IF NOT EXISTS timeline_cursors (
  chat_id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS timeline_changes (
  chat_id TEXT NOT NULL, seq INTEGER NOT NULL, revision INTEGER NOT NULL,
  PRIMARY KEY (chat_id, seq));
CREATE INDEX IF NOT EXISTS timeline_changes_chat_revision ON timeline_changes (chat_id, revision);
CREATE TABLE IF NOT EXISTS timeline_resets (
  chat_id TEXT PRIMARY KEY, revision INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS receipts (
  request_id TEXT PRIMARY KEY, chat_id TEXT NOT NULL, run_id TEXT NOT NULL, created_at TEXT NOT NULL, fingerprint TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS context_telemetry (
  chat_id TEXT PRIMARY KEY, used_tokens INTEGER, window_tokens INTEGER,
  source TEXT, compacted INTEGER NOT NULL DEFAULT 0, updated_at TEXT, window_model TEXT);
CREATE TABLE IF NOT EXISTS chat_queue (
  chat_id TEXT NOT NULL, id TEXT NOT NULL, position INTEGER NOT NULL, text TEXT NOT NULL,
  request_id TEXT NOT NULL UNIQUE, attachment_ids TEXT NOT NULL DEFAULT '[]', created_at TEXT NOT NULL,
  PRIMARY KEY (chat_id, id));
CREATE INDEX IF NOT EXISTS chat_queue_order ON chat_queue (chat_id, position);
${SUBAGENT_ITEMS_SQL}
`;

interface ChatRow {
  assistant?:number; assistant_instructions?:string; assistant_avatar?:string;
  id: string; folder_id: string | null; project_id: string | null; title: string;
  pinned: number; pin_order: number | null; archived: number; draft: string; status: string; updated_at: string;
  provider_id: string; provider_binding_id: string | null; provider_thread_provider_id: string | null; provider_thread_binding_id: string | null; provider_thread_driver?: string | null; provider_thread_model?: string | null; provider_thread_id: string | null; provider_turn_id: string | null; recovery: string | null; model: string; mode: string; permission_mode: string | null; error: string | null;
  unread?: number | null; last_viewed_at?: string | null;
  title_source?: string | null; origin_chat_id?: string | null; origin_item_id?: string | null; scratch_workspace_id?: string | null;
  snoozed_until?: string | null; snooze_activity?: number | null;
}
interface TimelineRow {
  seq: number; id: string; chat_id: string; kind: string; text: string; status: string | null;
  created_at: string; data: string | null;
}

function rowToChat(row: ChatRow): Chat {
  return {
    ...(row.assistant?{assistant:true as const,assistantInstructions:row.assistant_instructions??"",...(row.assistant_avatar?{assistantAvatar:row.assistant_avatar}: {})}:{}),
    id: row.id,
    ...(row.folder_id ? { folderId: row.folder_id } : {}),
    ...(row.project_id ? { projectId: row.project_id } : {}),
    title: row.title,
    pinned: row.pinned === 1,
    ...(row.pin_order === null ? {} : { pinOrder: row.pin_order }),
    archived: row.archived === 1,
    draft: row.draft,
    status: row.status as ChatStatus,
    updatedAt: row.updated_at,
    providerId: row.provider_id ?? '',
    ...(row.provider_binding_id ? {providerBindingId:row.provider_binding_id} : {}),
    ...(row.provider_thread_provider_id ? {providerThreadProviderId:row.provider_thread_provider_id} : {}),
    ...(row.provider_thread_binding_id ? {providerThreadBindingId:row.provider_thread_binding_id} : {}),
    ...(row.provider_thread_driver ? {providerThreadDriver:row.provider_thread_driver} : {}),
    ...(row.provider_thread_model ? {providerThreadModel:row.provider_thread_model} : {}),
    ...(row.provider_thread_id ? { providerThreadId: row.provider_thread_id } : {}),
    ...(row.provider_turn_id ? { providerTurnId: row.provider_turn_id } : {}),
    ...(row.recovery ? { recovery: readRecovery(row.recovery) } : {}),
    model: row.model,
    mode: row.mode as Chat['mode'],
    ...(row.permission_mode ? {permissionMode: row.permission_mode as Chat['permissionMode']} : {}),
    ...(row.error ? { error: row.error } : {}),
    ...(row.unread === 1 ? { unread: true } : {}),
    ...(row.last_viewed_at ? { lastViewedAt: row.last_viewed_at } : {}),
    titleSource: titleSource(row),
    ...(row.origin_chat_id ? { originChatId: row.origin_chat_id } : {}),
    ...(row.origin_item_id ? { originItemId: row.origin_item_id } : {}),
    ...(row.snoozed_until ? { snoozedUntil: row.snoozed_until } : {}),
    ...(row.snooze_activity === 1 ? { snoozeUntilActivity: true } : {}),
  };
}

/** Chats saved before titleSource existed: an untouched 'New chat' is still default; anything else keeps its name. */
function titleSource(row: ChatRow): ChatTitleSource {
  const value = row.title_source;
  return value === 'default' || value === 'generated' || value === 'user' ? value : row.title === DEFAULT_CHAT_TITLE ? 'default' : 'generated';
}
/** Copied history is read-only: nothing in it can still be running or waiting for an answer. */
const settledStatus = (status: string | null): string | null => status === 'running' ? 'interrupted' : status === 'pending' ? 'unavailable' : status;

function readRecovery(value: string): ChatRecovery {
  try {
    const parsed = JSON.parse(value) as ChatRecovery;
    if (parsed && ['admission-rejected','recovery-needed','failed','cancelled'].includes(parsed.kind) && typeof parsed.retryable === 'boolean' && typeof parsed.reason === 'string') return parsed;
  } catch { /* Unknown recovery state must not silently unlock dispatch. */ }
  return {kind:'recovery-needed',retryable:false,reason:'Saved provider recovery information is unavailable. Check the existing provider thread before continuing.'};
}

function rowToItem(row: TimelineRow): TimelineItem {
  let data = row.data ? JSON.parse(row.data) as Record<string, unknown> : undefined;
  // Older versions saved successful shell edits as commands. Recover only on read:
  // keep the original history, cursors and output, and never replay the command.
  if (row.kind === 'tool' && row.status === 'completed' && (data?.type === 'commandExecution' || (data?.type === 'fileChange' && typeof data.command === 'string'))) {
    const changes = shellPatchChanges({...data,type:'commandExecution'});
    if (changes.length) data = {...data, type: 'fileChange', changes};
  }
  return {
    id: row.id,
    chatId: row.chat_id,
    kind: row.kind as TimelineItem['kind'],
    text: row.text,
    ...(row.status ? { status: row.status } : {}),
    createdAt: row.created_at,
    ...(data ? { data } : {}),
  };
}

interface QueueRow { chat_id: string; id: string; text: string; request_id: string; attachment_ids: string; created_at: string }
function rowToQueued(row: QueueRow): QueuedMessage {
  let attachmentIds: string[] = [];
  try { const parsed: unknown = JSON.parse(row.attachment_ids); if (Array.isArray(parsed)) attachmentIds = parsed.filter((value): value is string => typeof value === 'string'); } catch { /* A corrupt list sends no attachments. */ }
  return { id: row.id, text: row.text, requestId: row.request_id, attachmentIds, createdAt: row.created_at };
}

/** PER-08: ordered, versioned schema steps. Additive column checks in the constructor stay idempotent for
 * pre-versioning databases; new schema changes go here so they get a backup, a transaction and a version. */
export const STORE_MIGRATIONS: readonly SchemaMigration[] = [
  {version: 1, name: 'adopt versioned schema', up: () => { /* Baseline: tables and columns as of 0.2.0 (created idempotently by SCHEMA). */ }},
  {version: 2, name: 'subagent transcripts', up: db => { db.exec(SUBAGENT_ITEMS_SQL); }},
  // #319: one Windows folder under several spellings (\\?\E:\x, E:\x, e:/x) becomes one folder, chats and project links moved.
  {version: 3, name: 'merge duplicate folders', up: db => { const merged = mergeDuplicateFolders(db); if (merged.moved) recordFolderAliases(db, merged.moved); }},
];

const now = (): string => new Date().toISOString();
/** #910: the meta key under which a route's last lane for a model is kept. */
const laneKey = (providerId: string, bindingId: string, model: string): string => `lane:${JSON.stringify([providerId, bindingId, model])}`;
const PROJECT_CHAT_EXPORT_LIMIT = 201;

export class AgentStore {
  private readonly db: DatabaseSync;
  /** What opening this database migrated (and where the pre-upgrade backup is). */
  readonly schemaMigration: MigrationResult;

  /** Raw handle for runtime modules that keep their own tables in this database. */
  database(): DatabaseSync { return this.db; }
  /** #1331: each chat's links to pull requests and issues (the chat record's `links`). */
  readonly links: ChatLinks;

  constructor(dataDir: string) {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(join(dataDir, 'muster-agent.sqlite'));
    chmodSync(join(dataDir, 'muster-agent.sqlite'), 0o600);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;');
    // PER-08: versioned upgrades. An existing database is backed up before any pending step runs.
    this.schemaMigration = runSchemaMigrations(this.db, join(dataDir, 'muster-agent.sqlite'), STORE_MIGRATIONS);
    this.db.exec(SCHEMA);
    this.links = new ChatLinks(() => this.db);
    this.migrateTimelineChanges();
    this.ensureTimelineTriggers();
    // Existing timelines start at an empty delta baseline. Triggers above
    // govern all subsequent inserts/updates and roll back with their tx.
    this.db.exec("INSERT OR IGNORE INTO timeline_cursors (chat_id, revision) SELECT DISTINCT chat_id, 0 FROM timeline");
    // Additive migration for databases created before pin ordering existed.
    const chatColumns = this.db.prepare("SELECT name FROM pragma_table_info('chats')").all() as { name: string }[];
    if (!chatColumns.some((c) => c.name === 'pin_order')) this.db.exec('ALTER TABLE chats ADD COLUMN pin_order INTEGER');
    if (!chatColumns.some((c) => c.name === 'provider_turn_id')) this.db.exec('ALTER TABLE chats ADD COLUMN provider_turn_id TEXT');
    if (!chatColumns.some((c) => c.name === 'recovery')) this.db.exec('ALTER TABLE chats ADD COLUMN recovery TEXT');
    if (!chatColumns.some((c) => c.name === 'permission_mode')) this.db.exec('ALTER TABLE chats ADD COLUMN permission_mode TEXT');
    if (!chatColumns.some((c) => c.name === 'provider_id')) this.db.exec("ALTER TABLE chats ADD COLUMN provider_id TEXT NOT NULL DEFAULT ''");
    // #688: the lane that made the provider thread (NULL = the route's own driver, e.g. Codex). #910: and the model it was made with.
    for (const column of ['provider_binding_id','provider_thread_provider_id','provider_thread_binding_id','provider_thread_driver','provider_thread_model','last_viewed_at']) if (!chatColumns.some(c=>c.name===column)) this.db.exec(`ALTER TABLE chats ADD COLUMN ${column} TEXT`);
    if (!chatColumns.some(c=>c.name==='unread')) this.db.exec('ALTER TABLE chats ADD COLUMN unread INTEGER NOT NULL DEFAULT 0');
    for (const column of ['title_source','origin_chat_id','origin_item_id']) if (!chatColumns.some(c=>c.name===column)) this.db.exec(`ALTER TABLE chats ADD COLUMN ${column} TEXT`);
    // #928: forks share the existing scratch workspace, independently of the origin chat's lifetime.
    if (!chatColumns.some(c=>c.name==='scratch_workspace_id')) this.db.exec('ALTER TABLE chats ADD COLUMN scratch_workspace_id TEXT');
    // 1 while the next send must seed a fresh provider conversation with the visible history (a fork, or an edit that replaced turns).
    if (!chatColumns.some(c=>c.name==='assistant_instructions')) this.db.exec("ALTER TABLE chats ADD COLUMN assistant_instructions TEXT NOT NULL DEFAULT ''");
    if (!chatColumns.some(c=>c.name==='assistant')) this.db.exec('ALTER TABLE chats ADD COLUMN assistant INTEGER NOT NULL DEFAULT 0');
    if (!chatColumns.some(c=>c.name==='assistant_avatar')) this.db.exec('ALTER TABLE chats ADD COLUMN assistant_avatar TEXT');
    if (!chatColumns.some(c=>c.name==='resume_digest')) this.db.exec('ALTER TABLE chats ADD COLUMN resume_digest INTEGER NOT NULL DEFAULT 0');
    // #910: 1 after the provider compacted its own thread, until a message that carried the ledger of earlier requests completes.
    if (!chatColumns.some(c=>c.name==='asks_due')) this.db.exec('ALTER TABLE chats ADD COLUMN asks_due INTEGER NOT NULL DEFAULT 0');
    // CHAT-15 snooze: an absolute wake instant and/or "until new activity".
    if (!chatColumns.some(c=>c.name==='snoozed_until')) this.db.exec('ALTER TABLE chats ADD COLUMN snoozed_until TEXT');
    if (!chatColumns.some(c=>c.name==='snooze_activity')) this.db.exec('ALTER TABLE chats ADD COLUMN snooze_activity INTEGER NOT NULL DEFAULT 0');
    // #739: which model reported the window, so a switch to another model does not inherit it.
    const telemetryColumns = this.db.prepare("SELECT name FROM pragma_table_info('context_telemetry')").all() as { name: string }[];
    if (!telemetryColumns.some(c=>c.name==='window_model')) this.db.exec('ALTER TABLE context_telemetry ADD COLUMN window_model TEXT');
    // NAV-05: manual sidebar folder order (NULL = after every ordered folder, by creation).
    const folderColumns = this.db.prepare("SELECT name FROM pragma_table_info('folders')").all() as { name: string }[];
    if (!folderColumns.some(c=>c.name==='position')) this.db.exec('ALTER TABLE folders ADD COLUMN position INTEGER');
    // UR-SR-a: the Agent/Ask/Plan picker is gone, so a legacy 'ask' chat could never regain write access. It becomes an
    // Agent chat that keeps its read-only policy (unless one was already chosen); the access chip can raise it again.
    this.db.exec("UPDATE chats SET mode='agent', permission_mode=COALESCE(permission_mode,'read-only') WHERE mode='ask'");
  }

  /** Migrate the pre-release append-only journal to one row per timeline item. */
  private migrateTimelineChanges(): void {
    const columns = this.db.prepare("SELECT name, pk FROM pragma_table_info('timeline_changes')").all() as { name: string; pk: number }[];
    const oldShape = columns.some((column) => column.name === 'revision' && column.pk === 2) && columns.some((column) => column.name === 'seq' && column.pk === 0);
    if (!oldShape) return;
    this.tx(() => {
    this.db.exec('DROP TRIGGER IF EXISTS timeline_revision_insert; DROP TRIGGER IF EXISTS timeline_revision_update;');
    this.db.exec('DROP INDEX IF EXISTS timeline_changes_chat_revision;');
    this.db.exec('ALTER TABLE timeline_changes RENAME TO timeline_changes_legacy;');
    this.db.exec('CREATE TABLE timeline_changes (chat_id TEXT NOT NULL, seq INTEGER NOT NULL, revision INTEGER NOT NULL, PRIMARY KEY (chat_id, seq));');
    this.db.exec('CREATE INDEX timeline_changes_chat_revision ON timeline_changes (chat_id, revision);');
    this.db.exec('INSERT INTO timeline_changes (chat_id, seq, revision) SELECT chat_id, seq, MAX(revision) FROM timeline_changes_legacy GROUP BY chat_id, seq;');
    this.db.exec('DROP TABLE timeline_changes_legacy;');
    });
  }

  private ensureTimelineTriggers(): void {
    this.db.exec(`
      CREATE TRIGGER IF NOT EXISTS timeline_revision_insert AFTER INSERT ON timeline BEGIN
        INSERT INTO timeline_cursors (chat_id, revision) VALUES (NEW.chat_id, 1)
          ON CONFLICT(chat_id) DO UPDATE SET revision = revision + 1;
        INSERT INTO timeline_changes (chat_id, seq, revision)
          SELECT NEW.chat_id, NEW.seq, revision FROM timeline_cursors WHERE chat_id = NEW.chat_id
          ON CONFLICT(chat_id, seq) DO UPDATE SET revision = excluded.revision;
      END;
      CREATE TRIGGER IF NOT EXISTS timeline_revision_update AFTER UPDATE OF kind, text, status, data, created_at ON timeline BEGIN
        INSERT INTO timeline_cursors (chat_id, revision) VALUES (NEW.chat_id, 1)
          ON CONFLICT(chat_id) DO UPDATE SET revision = revision + 1;
        INSERT INTO timeline_changes (chat_id, seq, revision)
          SELECT NEW.chat_id, NEW.seq, revision FROM timeline_cursors WHERE chat_id = NEW.chat_id
          ON CONFLICT(chat_id, seq) DO UPDATE SET revision = excluded.revision;
      END;
    `);
  }

  /** Run `fn` inside a transaction; rolls back on throw. */
  tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const value = fn();
      this.db.exec('COMMIT');
      return value;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private bumpVersion(): void {
    this.db
      .prepare("INSERT INTO meta (key, value) VALUES ('version', '1') ON CONFLICT(key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT)")
      .run();
  }

  private getMeta(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value;
  }

  snapshot(): Snapshot {
    const folders = (this.db.prepare('SELECT * FROM folders ORDER BY position IS NULL, position, created_at').all() as unknown as { id: string; path: string; name: string }[])
      .map(({ id, path, name }) => ({ id, path, name }));
    const queues = new Map<string, QueuedMessage[]>();
    for (const row of this.db.prepare('SELECT * FROM chat_queue ORDER BY chat_id, position').all() as unknown as QueueRow[]) {
      const list = queues.get(row.chat_id) ?? []; list.push(rowToQueued(row)); queues.set(row.chat_id, list);
    }
    const links = this.links.all();
    const chats = (this.db.prepare('SELECT * FROM chats ORDER BY updated_at DESC').all() as unknown as ChatRow[]).map(row => {
      const chat: Chat = rowToChat(row), queue = queues.get(chat.id), chatLinks = links.get(chat.id);
      return {...chat, ...(queue ? {queue} : {}), ...(chatLinks ? {links: chatLinks} : {})};
    });
    // primary_folder_id and archived are added lazily by the projects domain, so both stay optional.
    const projects = (this.db.prepare('SELECT * FROM projects').all() as unknown as { id: string; name: string; goal: string; folder_ids: string; primary_folder_id?: string | null; archived?: number | null }[])
      .map(({ id, name, goal, folder_ids, primary_folder_id, archived }) => ({ id, name, goal, folderIds: JSON.parse(folder_ids) as string[], ...(primary_folder_id ? { primaryFolderId: primary_folder_id } : {}), ...(archived ? { archived: true } : {}) }));
    const activeChatId = this.getMeta('activeChatId');
    return {
      folders,
      chats,
      projects,
      ...(activeChatId ? { activeChatId } : {}),
      version: Number(this.getMeta('version') ?? '0'),
    };
  }

  addFolder(path: string, name: string): Folder {
    return this.tx(() => {
      path = canonicalFolderPath(path);
      const key = canonicalFolderKey(path);
      const existing = (this.db.prepare('SELECT id, path, name FROM folders WHERE path = ?').get(path) as Folder | undefined)
        ?? (this.db.prepare('SELECT id, path, name FROM folders ORDER BY created_at, rowid').all() as unknown as Folder[]).find(row => canonicalFolderKey(row.path) === key);
      if (existing) return { id: existing.id, path: existing.path, name: existing.name };
      const folder: Folder = { id: randomUUID(), path, name };
      this.db.prepare('INSERT INTO folders (id, path, name, created_at) VALUES (?, ?, ?, ?)').run(folder.id, path, name, now());
      this.bumpVersion();
      return folder;
    });
  }

  /** Display label only; the path and every chat binding stay as they are. */
  renameFolder(id: string, name: string): Folder {
    return this.tx(() => {
      if (this.db.prepare('UPDATE folders SET name = ? WHERE id = ?').run(name, id).changes === 0) throw new Error('Folder does not exist.');
      this.bumpVersion();
      return this.folder(id)!;
    });
  }

  /** Point an existing folder (and so its chats, projects and memory) at the folder's new location. */
  relinkFolder(id: string, path: string): Folder {
    return this.tx(() => {
      if (!this.folder(id)) throw new Error('Folder does not exist.');
      path = canonicalFolderPath(path);
      const key = canonicalFolderKey(path);
      const other = (this.db.prepare('SELECT id, path, name FROM folders WHERE id != ?').all(id) as unknown as Array<{ id: string; path: string; name: string }>).find(row => canonicalFolderKey(row.path) === key);
      if (other) throw new Error(`That location is already in the sidebar as “${other.name}”.`);
      this.db.prepare('UPDATE folders SET path = ? WHERE id = ?').run(path, id);
      this.bumpVersion();
      return this.folder(id)!;
    });
  }

  /** Remove a folder from the sidebar. Chats keep their (now stale) binding so a restored chat reports the missing folder
   *  instead of silently running elsewhere; `archiveChats` archives the live ones in the same transaction. */
  removeFolder(id: string, archiveChats: boolean): number {
    return this.tx(() => {
      if (!this.folder(id)) throw new Error('Folder does not exist.');
      const live = (this.db.prepare('SELECT COUNT(*) AS n FROM chats WHERE folder_id = ? AND archived = 0').get(id) as { n: number }).n;
      if (live && !archiveChats) throw new Error(`${live} chat${live === 1 ? ' uses' : 's use'} this folder. Archive ${live === 1 ? 'it' : 'them'} to remove the folder.`);
      if (live) this.db.prepare('UPDATE chats SET archived = 1, pinned = 0, pin_order = NULL WHERE folder_id = ? AND archived = 0').run(id);
      for (const row of this.db.prepare('SELECT id, folder_ids FROM projects').all() as { id: string; folder_ids: string }[]) {
        let folderIds: unknown; try { folderIds = JSON.parse(row.folder_ids); } catch { continue; }
        if (Array.isArray(folderIds) && folderIds.includes(id)) this.db.prepare('UPDATE projects SET folder_ids = ? WHERE id = ?').run(JSON.stringify(folderIds.filter(value => value !== id)), row.id);
      }
      this.db.prepare('DELETE FROM folders WHERE id = ?').run(id);
      this.bumpVersion();
      return live;
    });
  }

  folder(id: string): Folder | undefined {
    const row = this.db.prepare('SELECT id, path, name FROM folders WHERE id = ?').get(id) as Folder | undefined;
    return row ? { id: row.id, path: row.path, name: row.name } : undefined;
  }

  project(id: string): Project | undefined {
    const row = this.db.prepare('SELECT id, name, goal, folder_ids FROM projects WHERE id = ?').get(id) as
      | { id: string; name: string; goal: string; folder_ids: string }
      | undefined;
    if (!row) return undefined;
    let folderIds: string[] = [];
    try {
      const parsed: unknown = JSON.parse(row.folder_ids);
      if (Array.isArray(parsed) && parsed.every(value => typeof value === 'string')) folderIds = parsed;
    } catch { /* Corrupt legacy folder list degrades to an empty attachment set. */ }
    return { id: row.id, name: row.name, goal: row.goal, folderIds };
  }

  /** Read only the latest bounded chat references for one Project export. */
  projectChats(id: string): Chat[] {
    const rows = this.db.prepare('SELECT * FROM chats WHERE project_id = ? ORDER BY updated_at DESC LIMIT ?').all(id, PROJECT_CHAT_EXPORT_LIMIT) as unknown as ChatRow[];
    return rows.map(rowToChat);
  }

  /** Creates a Project with its source folders and primary in one transaction; an unknown folder or primary writes nothing. */
  createProject(name: string, goal: string, folderIds: string[], primaryFolderId?: string | null, explicitId?: string): Project {
    return this.tx(() => {
      for (const folderId of folderIds) {
        if (!this.folder(folderId)) throw new Error(`Unknown folder: ${folderId}`);
      }
      if (primaryFolderId && !folderIds.includes(primaryFolderId)) throw new Error('The primary folder must be attached to the Project.');
      const primary = primaryFolderId ?? folderIds[0] ?? null;
      // Primary first, so every `folderIds[0]` default (chat.create, snapshots) follows the choice.
      const ordered = primary ? [primary, ...folderIds.filter(f => f !== primary)] : folderIds;
      const project: Project = { id: explicitId ?? randomUUID(), name, goal, folderIds: ordered, primaryFolderId: primary };
      // primary_folder_id is added lazily by the projects domain; write it when the column exists.
      const hasPrimary = (this.db.prepare("SELECT 1 AS present FROM pragma_table_info('projects') WHERE name = 'primary_folder_id'").get() as { present: number } | undefined) !== undefined;
      if (hasPrimary) this.db.prepare('INSERT INTO projects (id, name, goal, folder_ids, primary_folder_id) VALUES (?, ?, ?, ?, ?)').run(project.id, name, goal, JSON.stringify(ordered), primary);
      else this.db.prepare('INSERT INTO projects (id, name, goal, folder_ids) VALUES (?, ?, ?, ?)').run(project.id, name, goal, JSON.stringify(ordered));
      this.bumpVersion();
      return project;
    });
  }

  createChat(input: { /** #1266: a fixed id (a delegated child's id derived from its request); absent: a random one. */ id?: string; assistantName?:string; assistantAvatar?:string; folderId?: string; projectId?: string; model: string; providerId?: string; mode: Chat['mode']; permissionMode?: Chat['permissionMode'] }): Chat {
    return this.tx(() => {
      if (input.folderId && !this.folder(input.folderId)) throw new Error(`Unknown folder: ${input.folderId}`);
      if (input.projectId) {
        const project = this.db.prepare('SELECT folder_ids FROM projects WHERE id = ?').get(input.projectId) as {folder_ids: string} | undefined;
        if (!project) throw new Error(`Unknown project: ${input.projectId}`);
        const folderIds: string[] = JSON.parse(project.folder_ids);
        if (input.folderId && !folderIds.includes(input.folderId)) {
          throw new Error('The selected folder is not attached to this Project.');
        }
        if (!input.folderId && folderIds.length === 1) input = {...input, folderId: folderIds[0]};
        if (!input.folderId && folderIds.length > 1) throw new Error('Choose a Project folder for this chat.');
      }
      const id = input.id ?? randomUUID();
      if (input.id && this.chat(input.id)) throw new Error(`A chat with id ${input.id} already exists.`);
      this.db.prepare(
        "INSERT INTO chats (id, folder_id, project_id, title, updated_at, model, mode, permission_mode, provider_id, title_source, assistant, assistant_avatar) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(id, input.folderId ?? null, input.projectId ?? null, input.assistantName??DEFAULT_CHAT_TITLE, now(), input.model, input.mode, input.permissionMode ?? null, input.providerId ?? '',input.assistantName?'user':'default',input.assistantName?1:0,input.assistantAvatar??null);
      this.db.prepare("INSERT INTO meta (key, value) VALUES ('activeChatId', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(id);
      this.bumpVersion();
      return this.chat(id)!;
    });
  }

  chat(id: string): Chat | undefined {
    const row = this.db.prepare('SELECT * FROM chats WHERE id = ?').get(id) as ChatRow | undefined;
    return row ? rowToChat(row) : undefined;
  }

  /** A scratch workspace is stable across conversation forks. Never derive it from a provider thread or a turn. */
  scratchWorkspaceId(id: string): string {
    const row = this.db.prepare('SELECT scratch_workspace_id FROM chats WHERE id = ?').get(id) as {scratch_workspace_id: string | null} | undefined;
    if (!row) throw new Error('Chat does not exist.');
    return row.scratch_workspace_id || id;
  }

  /** A deleted origin's scratch folder still belongs to any surviving fork. */
  scratchWorkspaceInUse(id: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM chats WHERE COALESCE(scratch_workspace_id, id) = ? LIMIT 1').get(id);
  }

  updateChat(id: string, patch: Partial<Pick<Chat, 'assistantAvatar' | 'assistantInstructions' | 'title' | 'titleSource' | 'pinned' | 'archived' | 'draft' | 'model' | 'mode' | 'permissionMode' | 'status' | 'providerId' | 'providerBindingId'>> & {providerThreadId?:string|null; providerThreadProviderId?:string|null; providerThreadBindingId?:string|null; providerThreadDriver?:string|null; providerThreadModel?:string|null; providerTurnId?: string | null; recovery?: ChatRecovery | null; error?: string | null}): Chat {
    return this.tx(() => {
      const current = this.chat(id);
      if (!current) throw new Error(`Unknown chat: ${id}`);
      // CHAT-16 stable ordering: updated_at is last *activity*. Metadata-only edits (rename, pin, archive, draft, model,
      // mode, access, provider choice) never move a chat in the Recent sort.
      const activity = ['status', 'error', 'providerThreadId', 'providerTurnId', 'recovery'].some(key => (patch as Record<string, unknown>)[key] !== undefined);
      const sets: string[] = activity ? ['updated_at = ?'] : [];
      const values: (string | number | null)[] = activity ? [now()] : [];
      const map: Record<string, string> = {
        assistantInstructions:'assistant_instructions', assistantAvatar:'assistant_avatar', title: 'title', draft: 'draft', model: 'model', mode: 'mode', permissionMode: 'permission_mode', status: 'status', error: 'error', providerId:'provider_id', providerBindingId:'provider_binding_id', providerThreadProviderId:'provider_thread_provider_id', providerThreadBindingId:'provider_thread_binding_id', providerThreadDriver:'provider_thread_driver', providerThreadModel:'provider_thread_model', providerThreadId: 'provider_thread_id', providerTurnId: 'provider_turn_id',
      };
      for (const [key, column] of Object.entries(map)) {
        const value = (patch as Record<string, unknown>)[key];
        if (value !== undefined) { sets.push(`${column} = ?`); values.push(value as string | null); }
      }
      // A title set through here is a rename: generated titles never replace it.
      if (patch.title !== undefined || patch.titleSource !== undefined) { sets.push('title_source = ?'); values.push(patch.titleSource ?? 'user'); }
      if (patch.recovery !== undefined) { sets.push('recovery = ?'); values.push(patch.recovery === null ? null : JSON.stringify(patch.recovery)); }
      for (const key of ['pinned', 'archived'] as const) {
        if (patch[key] !== undefined) { sets.push(`${key} = ?`); values.push(patch[key] ? 1 : 0); }
      }
      if (patch.pinned !== undefined && patch.pinned !== current.pinned) {
        // Pin appends to the end of the pinned list; unpin clears the slot.
        sets.push('pin_order = ?');
        if (patch.pinned) {
          const row = this.db.prepare('SELECT MAX(pin_order) AS m FROM chats WHERE pinned = 1').get() as { m: number | null };
          values.push((row.m ?? 0) + 1);
        } else {
          values.push(null);
        }
      }
      if (sets.length) this.db.prepare(`UPDATE chats SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
      this.bumpVersion();
      return this.chat(id)!;
    });
  }

  /** UX-12/UX-23: set the whole visible pinned order at once (drag reorder). `ids` must be exactly the pinned, unarchived,
   *  awake chats (the Pinned group); snoozed pins keep their relative order after them until they wake. */
  reorderPins(ids: readonly string[]): void {
    this.tx(() => {
      const rows = this.db.prepare('SELECT id, snoozed_until, snooze_activity FROM chats WHERE pinned = 1 AND archived = 0 ORDER BY pin_order IS NULL, pin_order, updated_at DESC').all() as { id: string; snoozed_until: string | null; snooze_activity: number }[];
      const pinned = rows.filter(row => !row.snoozed_until && row.snooze_activity !== 1).map(row => row.id);
      if (ids.length !== pinned.length || new Set(ids).size !== ids.length || !ids.every(id => pinned.includes(id))) throw new Error('The pinned list changed. Try the move again.');
      const set = this.db.prepare('UPDATE chats SET pin_order = ? WHERE id = ?');
      [...ids, ...rows.map(row => row.id).filter(id => !pinned.includes(id))].forEach((id, index) => set.run(index + 1, id));
      this.bumpVersion();
    });
  }

  /** NAV-05: full folder order (every folder id). Positions become dense 1..n. */
  reorderFolders(ids: readonly string[]): void {
    this.tx(() => {
      const all = (this.db.prepare('SELECT id FROM folders').all() as { id: string }[]).map(row => row.id);
      if (ids.length !== all.length || new Set(ids).size !== ids.length || !ids.every(id => all.includes(id))) throw new Error('The folder list changed. Try the move again.');
      const set = this.db.prepare('UPDATE folders SET position = ? WHERE id = ?');
      ids.forEach((id, index) => set.run(index + 1, id));
      this.bumpVersion();
    });
  }

  /** NAV-05 keyboard/menu equivalent of a drag: swap with the neighbour in the visible order. No-op at either end. */
  moveFolder(id: string, direction: 'up' | 'down'): void {
    const order = this.snapshot().folders.map(folder => folder.id);
    const index = order.indexOf(id);
    if (index < 0) throw new Error('Folder does not exist.');
    const other = direction === 'up' ? index - 1 : index + 1;
    if (other < 0 || other >= order.length) return;
    [order[index], order[other]] = [order[other]!, order[index]!];
    this.reorderFolders(order);
  }

  /** CHAT-15: sleep until `until` (ISO instant) and/or new activity. Never touches status, draft or updated_at. */
  snoozeChat(id: string, until: string | null, untilActivity: boolean): Chat {
    return this.tx(() => {
      if (this.db.prepare('UPDATE chats SET snoozed_until = ?, snooze_activity = ? WHERE id = ?').run(until, untilActivity ? 1 : 0, id).changes === 0) throw new Error(`Unknown chat: ${id}`);
      this.bumpVersion();
      return this.chat(id)!;
    });
  }

  /** CHAT-15: clear a snooze. Returns false when the chat was already awake, so a wake is one transition however it races
   *  (timer, activity, manual, restart). A timed or activity wake marks the chat unread; a manual wake does not. */
  wakeChat(id: string, markUnread: boolean): boolean {
    return this.tx(() => {
      const changed = this.db.prepare('UPDATE chats SET snoozed_until = NULL, snooze_activity = 0' + (markUnread ? ', unread = 1' : '') + ' WHERE id = ? AND (snoozed_until IS NOT NULL OR snooze_activity = 1)').run(id).changes > 0;
      if (changed) this.bumpVersion();
      return changed;
    });
  }

  /** Chats whose timed snooze is due at `at`, plus the next future wake instant (for the timer). */
  dueSnoozes(at: Date): { due: string[]; next?: string } {
    const iso = at.toISOString();
    const due = (this.db.prepare('SELECT id FROM chats WHERE snoozed_until IS NOT NULL AND snoozed_until <= ?').all(iso) as { id: string }[]).map(row => row.id);
    const next = (this.db.prepare('SELECT MIN(snoozed_until) AS next FROM chats WHERE snoozed_until > ?').get(iso) as { next: string | null }).next;
    return { due, ...(next ? { next } : {}) };
  }

  /** CHAT-16: archive idle chats last active before `cutoff`. Pinned, snoozed, running, queued chats and `exclude`
   *  (needs-attention) are never touched; archiving is metadata, so updated_at stays. Returns the archived ids. */
  autoArchiveIdle(cutoff: string, exclude: ReadonlySet<string>): string[] {
    return this.tx(() => {
      const rows = this.db.prepare(
        "SELECT id FROM chats WHERE archived = 0 AND pinned = 0 AND status NOT IN ('running', 'stopping') AND snoozed_until IS NULL AND snooze_activity = 0 AND updated_at < ? AND NOT EXISTS (SELECT 1 FROM chat_queue q WHERE q.chat_id = chats.id)",
      ).all(cutoff) as { id: string }[];
      const ids = rows.map(row => row.id).filter(id => !exclude.has(id));
      const set = this.db.prepare('UPDATE chats SET archived = 1 WHERE id = ?');
      for (const id of ids) set.run(id);
      if (ids.length) this.bumpVersion();
      return ids;
    });
  }

  /** Swap a pinned chat with its neighbor in pin order. No-op at list edges. */
  movePin(id: string, direction: 'up' | 'down'): void {
    this.tx(() => {
      const chat = this.chat(id);
      if (!chat) throw new Error(`Unknown chat: ${id}`);
      if (!chat.pinned) throw new Error('Chat is not pinned.');
      if (chat.archived) throw new Error('Restore this chat before moving its pin.');
      const pinned = (this.db.prepare(
        'SELECT id, pin_order FROM chats WHERE pinned = 1 AND archived = 0 ORDER BY pin_order IS NULL, pin_order, updated_at DESC',
      ).all() as { id: string; pin_order: number | null }[]);
      const index = pinned.findIndex((r) => r.id === id);
      const other = direction === 'up' ? index - 1 : index + 1;
      if (other < 0 || other >= pinned.length) return;
      // Normalize to dense 1..n slots so legacy NULL orders become swappable.
      const set = this.db.prepare('UPDATE chats SET pin_order = ? WHERE id = ?');
      pinned.forEach((r, i) => set.run(i + 1, r.id));
      set.run(other + 1, pinned[index].id);
      set.run(index + 1, pinned[other].id);
      this.bumpVersion();
    });
  }

  setActiveChat(id: string): void {
    this.db.prepare("INSERT INTO meta (key, value) VALUES ('activeChatId', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(id);
  }

  activeChatId(): string | undefined { return this.getMeta('activeChatId'); }

  /** #910: the lane a provider route last ran a model on in a new conversation (null: the route's own driver). */
  rememberLane(providerId: string, bindingId: string, model: string, driver: string | null): void {
    this.db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(laneKey(providerId, bindingId, model), driver ?? '');
  }

  /** #910: what rememberLane saved; undefined when this model has not run on this route. */
  rememberedLane(providerId: string, bindingId: string, model: string): string | null | undefined {
    const value = this.getMeta(laneKey(providerId, bindingId, model));
    return value === undefined ? undefined : value || null;
  }

  /** Unread state never touches updated_at, so marking a chat read or unread does not reorder the sidebar. */
  setUnread(id: string, unread: boolean): boolean {
    const row = this.db.prepare('SELECT unread FROM chats WHERE id = ?').get(id) as { unread: number } | undefined;
    if (!row) throw new Error(`Unknown chat: ${id}`);
    if (unread) this.db.prepare('UPDATE chats SET unread = 1 WHERE id = ?').run(id);
    else this.db.prepare('UPDATE chats SET unread = 0, last_viewed_at = ? WHERE id = ?').run(now(), id);
    const changed = (row.unread === 1) !== unread;
    if (changed) this.bumpVersion();
    return changed;
  }

  /** Point a chat at another folder or Project without touching its history. Clears the provider thread: the old one ran elsewhere. */
  rebindChat(id: string, patch: { folderId?: string | null; projectId?: string | null }): Chat {
    return this.tx(() => {
      // Attaching a folder or Project is metadata: the chat keeps its place in the Recent sort (CHAT-16).
      const sets: string[] = [], values: (string | null)[] = [];
      if (patch.folderId !== undefined) {
        if (patch.folderId && !this.folder(patch.folderId)) throw new Error('Folder does not exist.');
        sets.push('folder_id = ?', 'provider_thread_id = NULL', 'provider_turn_id = NULL', 'provider_thread_provider_id = NULL', 'provider_thread_binding_id = NULL', 'provider_thread_driver = NULL', 'provider_thread_model = NULL'); values.push(patch.folderId);
      }
      if (patch.projectId !== undefined) { sets.push('project_id = ?'); values.push(patch.projectId); }
      if (!this.chat(id)) throw new Error(`Unknown chat: ${id}`);
      if (sets.length) this.db.prepare(`UPDATE chats SET ${sets.join(', ')} WHERE id = ?`).run(...values, id);
      this.bumpVersion();
      return this.chat(id)!;
    });
  }

  /** Permanently remove a chat and every row keyed to it, including tables other runtime modules keep in this database. */
  deleteChat(id: string): void {
    this.tx(() => {
      if (!this.chat(id)) throw new Error(`Unknown chat: ${id}`);
      const tables = (this.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[])
        .filter(({ name }) => /^[A-Za-z0-9_]+$/.test(name) && (this.db.prepare(`SELECT 1 FROM pragma_table_info('${name}') WHERE name = 'chat_id'`).get()));
      for (const { name } of tables) this.db.prepare(`DELETE FROM ${name} WHERE chat_id = ?`).run(id);
      this.db.prepare('DELETE FROM chats WHERE id = ?').run(id);
      if (this.getMeta('activeChatId') === id) this.db.prepare("DELETE FROM meta WHERE key = 'activeChatId'").run();
      this.bumpVersion();
    });
  }

  /** Persist the latest reliable telemetry for a chat (upsert, additive migration-safe). */
  setContextTelemetry(chatId: string, t: ContextTelemetry): void {
    this.liveTelemetry.add(chatId);
    this.db.prepare(
      'INSERT INTO context_telemetry (chat_id, used_tokens, window_tokens, source, compacted, updated_at, window_model) VALUES (?, ?, ?, ?, ?, ?, ?) '
      + 'ON CONFLICT(chat_id) DO UPDATE SET used_tokens = excluded.used_tokens, window_tokens = excluded.window_tokens, source = excluded.source, compacted = excluded.compacted, updated_at = excluded.updated_at, window_model = excluded.window_model',
    ).run(chatId, t.usedTokens, t.windowTokens, t.source, t.compacted ? 1 : 0, t.updatedAt, t.windowModel ?? null);
  }

  /** Chats whose telemetry this process received from the provider: they read back as 'live', not 'restored'. */
  private readonly liveTelemetry = new Set<string>();
  /**
   * Last persisted telemetry. A row written by an earlier process (before an app restart) is source
   * 'restored'; one this process received from the provider stays 'live'. Rows written by a corrupted
   * or future schema degrade to Unavailable, never to zero.
   */
  contextTelemetry(chatId: string): ContextTelemetry {
    const row = this.db.prepare('SELECT * FROM context_telemetry WHERE chat_id = ?').get(chatId) as
      | { used_tokens: number | null; window_tokens: number | null; source: string | null; compacted: number; updated_at: string | null; window_model?: string | null }
      | undefined;
    if (!row) return { usedTokens: null, windowTokens: null, source: null, compacted: false, updatedAt: null };
    const used = typeof row.used_tokens === 'number' && Number.isInteger(row.used_tokens) && row.used_tokens >= 0 && row.used_tokens <= 50_000_000 ? row.used_tokens : null;
    const window = typeof row.window_tokens === 'number' && Number.isInteger(row.window_tokens) && row.window_tokens > 0 && row.window_tokens <= 50_000_000 ? row.window_tokens : null;
    return {
      usedTokens: used,
      windowTokens: window,
      source: used !== null || window !== null || row.compacted === 1 ? (this.liveTelemetry.has(chatId) ? 'live' : 'restored') : null,
      compacted: row.compacted === 1,
      updatedAt: typeof row.updated_at === 'string' ? row.updated_at : null,
      ...(window !== null && typeof row.window_model === 'string' && row.window_model ? { windowModel: row.window_model } : {}),
    };
  }

  timeline(chatId: string): TimelineItem[] {
    return (this.db.prepare('SELECT * FROM timeline WHERE chat_id = ? ORDER BY seq').all(chatId) as unknown as TimelineRow[]).map(rowToItem);
  }

  /** #39: one chat's rows matching a fixed condition, in order. Never the whole history to find a few rows: on a
   *  20,000-row chat a whole read peaks the main process above 1 GB. `?1` in the condition is the chat id. */
  private timelineWhere(chatId: string, condition: string): TimelineItem[] {
    return (this.db.prepare(`SELECT * FROM timeline WHERE chat_id = ?1 AND (${condition}) ORDER BY seq`).all(chatId) as unknown as TimelineRow[]).map(rowToItem);
  }

  /** The latest turn: the last user message that was not a steer, and every row after it (all rows when there is none). */
  lastTurnItems(chatId: string): TimelineItem[] {
    return this.timelineWhere(chatId, "seq >= coalesce((SELECT MAX(seq) FROM timeline WHERE chat_id = ?1 AND kind = 'user' AND (data IS NULL OR json_extract(data, '$.steered') IS NOT 1)), 0)");
  }

  /** True when the chat has a user message (with visible text, when `withText`). */
  hasUserMessage(chatId: string, withText = false): boolean {
    return this.db.prepare(`SELECT 1 AS hit FROM timeline WHERE chat_id = ? AND kind = 'user'${withText ? " AND length(trim(text)) > 0" : ''} LIMIT 1`).get(chatId) !== undefined;
  }

  /** #401: the chat's newest message from the user (one indexed row, never the whole history). */
  lastUserItem(chatId: string): TimelineItem | undefined {
    const row = this.db.prepare("SELECT * FROM timeline WHERE chat_id = ? AND kind = 'user' ORDER BY seq DESC LIMIT 1").get(chatId) as TimelineRow | undefined;
    return row ? rowToItem(row) : undefined;
  }

  /** #175: the chat's newest reply with text (one indexed row, never the whole history). */
  lastAssistantItem(chatId: string): TimelineItem | undefined {
    const row = this.db.prepare("SELECT * FROM timeline WHERE chat_id = ? AND kind = 'assistant' AND length(trim(text)) > 0 ORDER BY seq DESC LIMIT 1").get(chatId) as TimelineRow | undefined;
    return row ? rowToItem(row) : undefined;
  }

  /** #175: the chat's newest shell command rows (at most `limit`), oldest first. */
  commandItems(chatId: string, limit = 200): TimelineItem[] {
    return (this.db.prepare("SELECT * FROM timeline WHERE chat_id = ? AND kind = 'tool' AND json_extract(data, '$.type') = 'commandExecution' ORDER BY seq DESC LIMIT ?").all(chatId, limit) as unknown as TimelineRow[]).map(rowToItem).reverse();
  }

  /** The chat's notices of one `data.kind`, in order. */
  noticesOfKind(chatId: string, kind: string): TimelineItem[] {
    return (this.db.prepare("SELECT * FROM timeline WHERE chat_id = ? AND kind = 'notice' AND json_extract(data, '$.kind') = ? ORDER BY seq").all(chatId, kind) as unknown as TimelineRow[]).map(rowToItem);
  }

  /** #39: rows a restart must settle (open approvals and questions, notices still running) across every chat, without reading whole histories. */
  unsettledItems(): TimelineItem[] {
    return (this.db.prepare("SELECT * FROM timeline WHERE (kind IN ('approval', 'question') AND status = 'pending') OR (kind = 'notice' AND status = 'running') ORDER BY chat_id, seq").all() as unknown as TimelineRow[]).map(rowToItem);
  }

  /** #906: notices still waiting on the person (a run paused while they have control), so a restart re-arms them. */
  pendingNotices(kind: string): TimelineItem[] {
    return (this.db.prepare("SELECT * FROM timeline WHERE kind = 'notice' AND status = 'pending' ORDER BY chat_id, seq").all() as unknown as TimelineRow[]).map(rowToItem).filter(item => item.data?.kind === kind);
  }

  /** True while the chat waits on the user for an approval or an answer. */
  /** #1316: this chat's approval cards that lapsed across a restart and whose agent was not yet told (see `tellAgent`). */
  untoldApprovals(chatId: string): TimelineItem[] {
    return (this.db.prepare("SELECT * FROM timeline WHERE chat_id = ? AND kind = 'approval' AND status = 'expired' AND json_extract(data, '$.tellAgent') IS NOT NULL AND json_extract(data, '$.agentToldAt') IS NULL ORDER BY seq LIMIT 20").all(chatId) as unknown as TimelineRow[]).map(rowToItem);
  }
  hasPendingDecision(chatId: string, kinds: readonly ('approval' | 'question')[] = ['approval', 'question']): boolean {
    return this.db.prepare(`SELECT 1 AS hit FROM timeline WHERE chat_id = ? AND kind IN (${kinds.map(() => '?').join(', ')}) AND status = 'pending' LIMIT 1`).get(chatId, ...kinds) !== undefined;
  }

  /** #39: the tool rows that can carry file edits, in order: change lists, and successful shell patches (rowToItem turns those into changes). */
  editItems(chatId: string): TimelineItem[] {
    return this.timelineWhere(chatId, "kind = 'tool' AND (instr(data, '\"changes\"') > 0 OR instr(data, 'Success. Updated the following files') > 0)");
  }

  /** True when one of this chat's own rows (a tool row, a reply) names the path. The gate for reading an image outside every folder. */
  chatMentionsPath(chatId: string, path: string): boolean {
    if (!path || path.includes('\0')) return false;
    const escaped = JSON.stringify(path).slice(1, -1);
    const row = this.db.prepare("SELECT 1 AS hit FROM timeline WHERE chat_id = ? AND kind <> 'user' AND (instr(data, ?) > 0 OR instr(text, ?) > 0) LIMIT 1").get(chatId, escaped, path);
    return row !== undefined;
  }

  /** Full ordered timeline plus its per-chat cursor, including empty chats. With `window`, only a page of it: the
   *  latest `limit` rows (and every row from `fromSeq` on), or the `limit` rows just before `beforeSeq`. A chat opens on
   *  its latest page, so a 100,000-row history is never read, parsed and copied to the renderer just to show its end. */
  timelineSnapshot(chatId: string, compact = false, window?: {limit?: number; fromSeq?: number; beforeSeq?: number}): TimelineSnapshot {
    if (!window) {
      if (!compact) return {items:this.timeline(chatId), revision:this.timelineRevision(chatId)};
      return {...this.compactRows(this.db.prepare('SELECT * FROM timeline WHERE chat_id = ? ORDER BY seq').iterate(chatId)), revision:this.timelineRevision(chatId)};
    }
    const {limit, fromSeq, beforeSeq} = window;
    // One statement per page: each row carries the chat's first position, so "are there older rows?" needs no extra read.
    const first = '(SELECT MIN(seq) FROM timeline WHERE chat_id = ?1) AS first_seq';
    const rows = (beforeSeq !== undefined
      ? (this.db.prepare(`SELECT t.*, ${first} FROM timeline t WHERE t.chat_id = ?1 AND t.seq < ?2 ORDER BY t.seq DESC LIMIT ?3`).all(chatId, beforeSeq, limit ?? -1)).reverse()
      : limit === undefined
        ? this.db.prepare(`SELECT t.*, ${first} FROM timeline t WHERE t.chat_id = ?1 AND t.seq >= ?2 ORDER BY t.seq`).all(chatId, fromSeq ?? 0)
      // The latest `limit` rows; a re-read also keeps every row from `fromSeq` on, which the reader already paged in.
      : this.db.prepare(`SELECT t.*, ${first} FROM timeline t WHERE t.chat_id = ?1
          AND t.seq >= MIN(COALESCE((SELECT seq FROM timeline WHERE chat_id = ?1 ORDER BY seq DESC LIMIT 1 OFFSET ?2), -1), ?3) ORDER BY t.seq`)
        .all(chatId, limit - 1, fromSeq ?? Number.MAX_SAFE_INTEGER)) as unknown as Array<TimelineRow & {first_seq: number}>;
    const page = compact ? this.compactRows(rows) : this.plainRows(rows);
    const startSeq = page.startSeq ?? beforeSeq;
    const hasEarlier = rows.length > 0 && rows[0]!.first_seq < rows[0]!.seq;
    return {items:page.items, revision:this.timelineRevision(chatId), ...(page.outputSpans?.length ? {outputSpans:page.outputSpans} : {}), ...(startSeq !== undefined ? {startSeq} : {}), hasEarlier};
  }

  private plainRows(rows: Iterable<unknown>): {items: TimelineItem[]; startSeq?: number; outputSpans?: undefined} {
    const items: TimelineItem[] = [];
    let startSeq: number | undefined;
    for (const row of rows) { startSeq ??= (row as TimelineRow).seq; items.push(rowToItem(row as TimelineRow)); }
    return {items, ...(startSeq !== undefined ? {startSeq} : {})};
  }

  /** Stream rows so SQLite's raw JSON strings need not coexist with the full parsed array.
   *  Only omit an output when the exact string can be recovered from this row's text. */
  private compactRows(rows: Iterable<unknown>): {items: TimelineItem[]; startSeq?: number; outputSpans?: NonNullable<TimelineSnapshot['outputSpans']>} {
    const items: TimelineItem[] = [];
    const outputSpans: NonNullable<TimelineSnapshot['outputSpans']> = [];
    let startSeq: number | undefined;
    for (const row of rows) {
      startSeq ??= (row as TimelineRow).seq;
      const item = rowToItem(row as TimelineRow);
      const output = item.data?.output;
      if (item.kind === 'tool' && typeof output === 'string' && output.length >= 256) {
        const start = item.text.indexOf(output);
        if (start >= 0) {
          outputSpans.push([items.length, start, output.length]);
          item.data!.output = null;
        }
      }
      items.push(item);
    }
    return {items, ...(startSeq !== undefined ? {startSeq} : {}), ...(outputSpans.length ? {outputSpans} : {})};
  }

  /** The per-chat timeline cursor alone (no rows): a cheap "did anything change?" probe for caches. */
  timelineRevision(chatId: string): number {
    const row = this.db.prepare('SELECT revision FROM timeline_cursors WHERE chat_id = ?').get(chatId) as { revision: number } | undefined;
    return row?.revision ?? 0;
  }

  /** Return each row changed after `since`, ordered by its original sequence. */
  timelineChanges(chatId: string, since: number): { items: TimelineItem[]; revision: number; seqs?: number[] } {
    if (!Number.isSafeInteger(since) || since < 0) throw new Error('Invalid timeline revision cursor.');
    const cursor = this.db.prepare('SELECT revision FROM timeline_cursors WHERE chat_id = ?').get(chatId) as { revision: number } | undefined;
    const revision = cursor?.revision ?? 0;
    if (since > revision) throw new Error(`Timeline revision ${since} is ahead of current revision ${revision}.`);
    const rows = this.db.prepare(
      'SELECT t.* FROM timeline t JOIN timeline_changes c ON c.chat_id = t.chat_id AND c.seq = t.seq WHERE t.chat_id = ? AND c.revision > ? ORDER BY t.seq',
    ).all(chatId, since) as unknown as TimelineRow[];
    return { items: rows.map(rowToItem), revision, ...(rows.length ? {seqs: rows.map(row => row.seq)} : {}) };
  }

  /** #1245: one read of what views summarizing a whole chat need from the rows before `beforeSeq`, so a chat opened on its
   *  latest page still shows its whole Summary, message history, turn list and import banner without reading every row.
   *  Each user message carries its turn's first reply with visible text (its first 2,000 characters: the turn preview
   *  reads no more) rather than the reply row itself. Reads keep their paths, not their output. The latest tool row is
   *  whole (the Summary's "now" line falls back to it). */
  timelineDigest(chatId: string, beforeSeq: number): TimelineDigest {
    const rows = this.db.prepare(`WITH t AS (
        SELECT seq, id, chat_id, kind, text, status, created_at, data,
          CASE WHEN kind = 'tool' THEN json_extract(data, '$.type') END AS tool_type,
          -- An older shell edit becomes a file edit on read (rowToItem); its output says so.
          kind = 'tool' AND status = 'completed' AND json_extract(data, '$.type') = 'commandExecution'
            AND instr(COALESCE(json_extract(data, '$.aggregatedOutput'), json_extract(data, '$.output'), ''), 'Success. Updated the following files') > 0 AS shell_edit,
          kind = 'assistant' AND length(trim(substr(text, 1, 2000), char(32, 9, 10, 11, 12, 13, 160))) > 0 AS spoken,
          SUM(kind = 'user') OVER (ORDER BY seq ROWS UNBOUNDED PRECEDING) AS turn
        FROM timeline WHERE chat_id = ?1 AND seq < ?2
      ), ranked AS (
        SELECT *,
          CASE WHEN spoken AND turn > 0 THEN ROW_NUMBER() OVER (PARTITION BY turn, spoken ORDER BY seq) END AS reply_rank,
          CASE WHEN kind = 'tool' THEN ROW_NUMBER() OVER (PARTITION BY kind = 'tool' ORDER BY seq DESC) END AS recent
        FROM t
      ), replies AS (SELECT turn, substr(text, 1, 2000) AS reply FROM ranked WHERE reply_rank = 1)
      SELECT r.seq, r.id, r.chat_id, r.kind, r.status, r.created_at,
        CASE WHEN r.kind = 'tool' AND r.recent > 1 AND NOT r.shell_edit AND r.tool_type IN ('fileRead', 'imageView', 'commandExecution') THEN '' ELSE r.text END AS text,
        CASE WHEN r.kind = 'tool' AND r.recent > 1 AND NOT r.shell_edit AND r.tool_type IN ('fileRead', 'imageView', 'commandExecution') THEN json_remove(r.data, '$.output', '$.aggregatedOutput') ELSE r.data END AS data,
        replies.reply AS reply
      FROM ranked r LEFT JOIN replies ON r.kind = 'user' AND replies.turn = r.turn
      WHERE r.kind = 'user'
        OR (r.kind = 'notice' AND json_extract(r.data, '$.kind') IN ('imported', 'delegated-task'))
        OR (r.kind = 'tool' AND (r.recent = 1 OR r.shell_edit OR r.tool_type IN ('fileChange', 'collabAgentToolCall', 'fileRead', 'imageView')
          OR (r.tool_type = 'commandExecution' AND json_extract(r.data, '$.commandActions[0].type') = 'read')))
      ORDER BY r.seq`).all(chatId, beforeSeq) as unknown as Array<TimelineRow & {reply: string | null}>;
    const replies: Record<string, string> = {};
    for (const row of rows) if (row.reply !== null) replies[row.id] = row.reply;
    return {items: rows.map(rowToItem), seqs: rows.map(row => row.seq), replies, beforeSeq, revision: this.timelineRevision(chatId)};
  }

  /** #1239: reconnect replay. The rows added or changed after `after` (a revision the client applied), or `reset` when the log
   *  cannot replay it: the cursor is ahead of this chat, or an Edit › Replace removed rows after it (removals never travel). */
  timelineSince(chatId: string, after: number): { items: TimelineItem[]; revision: number; after: number; reset?: true; seqs?: number[] } {
    if (!Number.isSafeInteger(after) || after < 0) throw new Error('Invalid timeline revision cursor.');
    const revision = this.timelineRevision(chatId);
    const removed = (this.db.prepare('SELECT revision FROM timeline_resets WHERE chat_id = ?').get(chatId) as { revision: number } | undefined)?.revision ?? 0;
    if (after > revision || after < removed) return { items: [], revision, after, reset: true };
    return { ...this.timelineChanges(chatId, after), after };
  }

  /** A group reply and its task receipt live in different databases. Reconcile the gap on restart. */
  hasGroupReply(chatId:string,taskId:string):boolean {
    return !!this.db.prepare(`SELECT 1 FROM timeline WHERE chat_id=? AND kind='assistant'
      AND json_valid(data) AND json_extract(data,'$.taskId')=? AND json_extract(data,'$.groupRequestId') IS NOT NULL LIMIT 1`).get(chatId,taskId);
  }

  appendItem(chatId: string, kind: TimelineItem['kind'], text: string, status?: string, data?: Record<string, unknown>): TimelineItem {
    if (hasLiterals()) { text = redactLiterals(chatId, text); if (data) data = redactLiteralsDeep(chatId, data); }
    if (hasKnownSecrets()) { text = redactKnownSecrets(text); if (data) data = redactKnownSecretsDeep(data); }
    const item: TimelineItem = {
      id: randomUUID(), chatId, kind, text, ...(status ? { status } : {}), createdAt: now(), ...(data ? { data } : {}),
    };
    this.db.prepare('INSERT INTO timeline (id, chat_id, kind, text, status, created_at, data) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(item.id, chatId, kind, text, status ?? null, item.createdAt, data ? JSON.stringify(data) : null);
    return item;
  }

  updateItem(id: string, text: string, status?: string, data?: Record<string, unknown>): void {
    if (hasLiterals()) { const chatId = (this.db.prepare('SELECT chat_id FROM timeline WHERE id = ?').get(id) as { chat_id: string } | undefined)?.chat_id; if (chatId) { text = redactLiterals(chatId, text); if (data) data = redactLiteralsDeep(chatId, data); } }
    if (hasKnownSecrets()) { text = redactKnownSecrets(text); if (data) data = redactKnownSecretsDeep(data); }
    this.db.prepare('UPDATE timeline SET text = ?, status = ?, data = COALESCE(?, data) WHERE id = ?').run(text, status ?? null, data ? JSON.stringify(data) : null, id);
  }

  /** Insert or update one row of a child thread's transcript (id is unique per chat). A repeat keeps its position and creation time. */
  upsertSubagentItem(chatId: string, threadId: string, row: {id: string; kind: TimelineItem['kind']; text: string; status?: string; data?: Record<string, unknown>}): void {
    this.db.prepare(`INSERT INTO subagent_items (chat_id, thread_id, id, kind, text, status, created_at, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (chat_id, id) DO UPDATE SET text = excluded.text, status = excluded.status, data = COALESCE(excluded.data, data)`)
      .run(chatId, threadId, row.id, row.kind, row.text, row.status ?? null, now(), row.data ? JSON.stringify(row.data) : null);
  }
  /** A child thread's saved transcript in arrival order. */
  subagentItems(chatId: string, threadId: string): TimelineItem[] {
    const rows = this.db.prepare('SELECT * FROM subagent_items WHERE chat_id = ? AND thread_id = ? ORDER BY seq').all(chatId, threadId) as unknown as TimelineRow[];
    return rows.map(rowToItem);
  }
  /** A run that ended (or the app restarted) leaves no child row running. */
  settleSubagentItems(chatId: string, status = 'interrupted'): void {
    this.db.prepare("UPDATE subagent_items SET status = ? WHERE chat_id = ? AND status = 'running'").run(status, chatId);
  }
  /** #387: a settled run (or a restart) leaves no tool row running. Rows the provider never closed become interrupted
   *  (shown as Stopped), keeping their output; `startedAt` gives a duration when the caller knows when each started. */
  settleToolItems(chatId: string, startedAt?: (item: TimelineItem) => number | undefined): void {
    for (const item of this.timelineWhere(chatId, "kind = 'tool' AND status = 'running'")) {
      if (item.kind !== 'tool' || item.status !== 'running') continue;
      const started = startedAt?.(item) ?? Date.parse(item.createdAt);
      this.updateItem(item.id, item.text, 'interrupted', {...item.data, awaitingApproval: undefined, ...(Number.isFinite(started) && item.data?.durationMs === undefined ? {durationMs: Math.max(0, Date.now() - started)} : {})});
    }
  }

  /** A spawn report that still says a child is running, in a run that no longer exists, is settled as interrupted. */
  interruptRunningChildren(chatId: string): void {
    const endedAt = now();
    for (const item of this.timelineWhere(chatId, "kind = 'tool' AND instr(data, 'collabAgentToolCall') > 0")) {
      const data = item.data;
      if (item.kind !== 'tool' || data?.type !== 'collabAgentToolCall' || data.agentsStates == null) continue;
      const wasText = typeof data.agentsStates === 'string';
      let states: unknown = data.agentsStates;
      if (wasText) { try { states = JSON.parse(data.agentsStates as string); } catch { continue; } }
      if (!states || typeof states !== 'object' || Array.isArray(states)) continue;
      let changed = false;
      const next: Record<string, unknown> = {};
      for (const [id, value] of Object.entries(states as Record<string, unknown>)) {
        const info = value && typeof value === 'object' ? value as Record<string, unknown> : undefined;
        if (info?.status === 'running' || info?.status === 'inProgress') { next[id] = {...info, status: 'interrupted', endedAt}; changed = true; } else next[id] = value;
      }
      if (changed) this.updateItem(item.id, item.text, item.status === 'running' ? 'interrupted' : item.status, {...data, agentsStates: wasText ? JSON.stringify(next) : next});
    }
  }

  /** Tool rows still 'running' after their run ended (a stop, a crash, a quit) are settled as interrupted, never left spinning.
   *  With no chat id: every chat that is not running (used at launch, when nothing runs yet). Returns how many rows changed. */
  settleRunningTools(chatId?: string): number {
    const result = chatId
      ? this.db.prepare("UPDATE timeline SET status = 'interrupted' WHERE chat_id = ? AND kind = 'tool' AND status = 'running'").run(chatId)
      : this.db.prepare("UPDATE timeline SET status = 'interrupted' WHERE kind = 'tool' AND status = 'running' AND chat_id IN (SELECT id FROM chats WHERE status NOT IN ('running', 'stopping'))").run();
    return Number(result.changes);
  }

  item(id: string): TimelineItem | undefined {
    const row = this.db.prepare('SELECT * FROM timeline WHERE id = ?').get(id) as TimelineRow | undefined;
    return row ? rowToItem(row) : undefined;
  }

  receipt(requestId: string): { runId: string; chatId: string; fingerprint: string } | undefined {
    const row = this.db.prepare('SELECT run_id, chat_id, fingerprint FROM receipts WHERE request_id = ?').get(requestId) as { run_id: string; chat_id: string; fingerprint: string } | undefined;
    return row ? { runId: row.run_id, chatId: row.chat_id, fingerprint: row.fingerprint } : undefined;
  }

  /**
   * Idempotent send: persists the receipt + user message + running status in
   * one transaction. Returns the existing runId when the requestId was seen.
   */
  recordSend(chatId: string, requestId: string, text: string, fingerprint = createHash('sha256').update(text).digest('hex'), options: { userData?: Record<string, unknown>; within?: () => void; preserveDraft?: boolean; reuseUserItemId?: string } = {}): { runId: string; replay: boolean } {
    return this.tx(() => {
      const existing = this.receipt(requestId);
      if (existing) {
        if (existing.chatId !== chatId || existing.fingerprint !== fingerprint) throw new Error('requestId conflicts with the original request.');
        return { runId: existing.runId, replay: true };
      }
      const chat = this.chat(chatId);
      if (!chat) throw new Error(`Unknown chat: ${chatId}`);
      if (chat.recovery?.kind === 'recovery-needed') throw new Error('This chat needs its provider status checked before another message can be sent.');
      if (chat.status === 'running' || chat.status === 'stopping') throw new Error('Chat is already running; stop it first.');
      const runId = randomUUID();
      this.db.prepare('INSERT INTO receipts (request_id, chat_id, run_id, created_at, fingerprint) VALUES (?, ?, ?, ?, ?)').run(requestId, chatId, runId, now(), fingerprint);
      // F46: Retry re-runs the turn's own prompt; the transcript keeps that one user message instead of a copy.
      const reused = options.reuseUserItemId ? this.item(options.reuseUserItemId) : undefined;
      if (reused && (reused.chatId !== chatId || reused.kind !== 'user')) throw new Error('Retry can only re-run this chat’s own message.');
      if (!reused) this.appendItem(chatId, 'user', text, undefined, options.userData);
      options.within?.();
      const sets: Record<string, unknown> = { status: 'running', ...(options.preserveDraft ? {} : {draft:''}), error: null, providerTurnId: null, recovery: null };
      // Provisional name while the first turn runs; settleTitle() makes it final. Renamed chats keep their name, even 'New chat'.
      // #1366, #1371: Muster's own messages (a carry-on after a restored approval, a wake report) are not the person's words, so they never name the chat.
      if (chat.titleSource === 'default' && !options.userData?.approvalAnswer && !isMusterReport(options.userData)) { const title = generateChatTitle(redactKnownSecrets(text)); if (title) sets.title = title; }
      this.updateChatRaw(chatId, sets);
      this.bumpVersion();
      return { runId, replay: false };
    });
  }

  /** After a completed turn: a chat still on its default name gets a summary title from its first exchange. */
  settleTitle(chatId: string): boolean {
    return this.tx(() => {
      const chat = this.chat(chatId);
      if (!chat || chat.titleSource !== 'default') return false;
      // #1371: Muster's own reports (wakes, delegated chats' reports) are not the user's words and never name the chat.
      const first = (kind: string) => (this.db.prepare(`SELECT text FROM timeline WHERE chat_id = ? AND kind = ? AND (data IS NULL OR (json_extract(data, '$.forked') IS NULL
        AND COALESCE(json_extract(data, '$.origin'), '') != '${MUSTER_REPORT_ORIGIN}' AND COALESCE(json_extract(data, '$.kind'), '') != 'delegation-report')) ORDER BY seq LIMIT 1`).get(chatId, kind) as { text: string } | undefined)?.text ?? '';
      const prompt = first('user');
      if (!prompt) return false;
      const title = generateChatTitle(redactKnownSecrets(prompt), redactKnownSecrets(first('assistant'))) ?? chat.title;
      this.db.prepare("UPDATE chats SET title = ?, title_source = 'generated' WHERE id = ?").run(title, chatId);
      this.bumpVersion();
      return true;
    });
  }

  /** New chat with `originId`'s folder, project, model, mode, access and provider, and a read-only copy of its history
   *  through `fromItemId` (everything when absent). No provider thread: the first send carries a digest instead. */
  forkChat(originId: string, fromItemId?: string | null): Chat {
    return this.tx(() => {
      const origin = this.db.prepare('SELECT * FROM chats WHERE id = ?').get(originId) as ChatRow | undefined;
      if (!origin) throw new Error('Chat does not exist.');
      let through = fromItemId === null ? 0 : Number.MAX_SAFE_INTEGER;
      if (fromItemId) {
        const row = this.db.prepare('SELECT seq FROM timeline WHERE id = ? AND chat_id = ?').get(fromItemId, originId) as { seq: number } | undefined;
        if (!row) throw new Error('That message is no longer in this chat.');
        through = row.seq;
      }
      const id = randomUUID(), source = titleSource(origin);
      this.db.prepare(
        'INSERT INTO chats (id, folder_id, project_id, title, updated_at, model, mode, permission_mode, provider_id, title_source, origin_chat_id, origin_item_id, scratch_workspace_id, resume_digest) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)',
      ).run(id, origin.folder_id, origin.project_id, origin.title, now(), origin.model, origin.mode, origin.permission_mode, origin.provider_id ?? '', source, originId, fromItemId ?? null, origin.scratch_workspace_id || originId);
      const rows = this.db.prepare('SELECT * FROM timeline WHERE chat_id = ? AND seq <= ? ORDER BY seq').all(originId, through) as unknown as TimelineRow[];
      const insert = this.db.prepare('INSERT INTO timeline (id, chat_id, kind, text, status, created_at, data) VALUES (?, ?, ?, ?, ?, ?, ?)');
      for (const row of rows) {
        let data: Record<string, unknown> = {};
        try { if (row.data) data = JSON.parse(row.data) as Record<string, unknown>; } catch { /* unreadable details are dropped from the copy */ }
        insert.run(randomUUID(), id, row.kind, row.text, settledStatus(row.status), row.created_at, JSON.stringify({ ...data, forked: true, originItemId: row.id }));
      }
      this.db.prepare("INSERT INTO timeline_cursors (chat_id, revision) VALUES (?, 0) ON CONFLICT(chat_id) DO NOTHING").run(id);
      this.db.prepare("INSERT INTO meta (key, value) VALUES ('activeChatId', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(id);
      this.bumpVersion();
      return this.chat(id)!;
    });
  }

  /** Edit › Replace: drop `itemId` and everything after it, and start a fresh provider conversation seeded with what is left. */
  truncateFrom(chatId: string, itemId: string): void {
    this.tx(() => {
      const row = this.db.prepare('SELECT seq FROM timeline WHERE id = ? AND chat_id = ?').get(itemId, chatId) as { seq: number } | undefined;
      if (!row) throw new Error('That message is no longer in this chat.');
      this.db.prepare('DELETE FROM timeline_changes WHERE chat_id = ? AND seq >= ?').run(chatId, row.seq);
      this.db.prepare('DELETE FROM timeline WHERE chat_id = ? AND seq >= ?').run(chatId, row.seq);
      // Deletions never travel as patches; the bump makes every replica take the next snapshot.
      this.db.prepare('INSERT INTO timeline_cursors (chat_id, revision) VALUES (?, 1) ON CONFLICT(chat_id) DO UPDATE SET revision = revision + 1').run(chatId);
      // #1239: a replay cursor from before this revision cannot see the removal; timelineSince answers reset for it.
      this.db.prepare('INSERT INTO timeline_resets (chat_id, revision) SELECT chat_id, revision FROM timeline_cursors WHERE chat_id = ? ON CONFLICT(chat_id) DO UPDATE SET revision = excluded.revision').run(chatId);
      this.db.prepare('UPDATE chats SET provider_thread_id = NULL, provider_turn_id = NULL, provider_thread_provider_id = NULL, provider_thread_binding_id = NULL, provider_thread_driver = NULL, provider_thread_model = NULL, recovery = NULL, error = NULL, resume_digest = 1, updated_at = ? WHERE id = ?').run(now(), chatId);
      this.bumpVersion();
    });
  }

  /** True while the next send must carry the visible history (see resume_digest). */
  needsDigest(chatId: string): boolean {
    return (this.db.prepare('SELECT resume_digest FROM chats WHERE id = ?').get(chatId) as { resume_digest: number } | undefined)?.resume_digest === 1;
  }
  /** Folder ids merged by migration v3 that stores in other database files have not remapped yet. */
  pendingFolderAliases(): Record<string, string> { return pendingFolderAliases(this.db); }
  clearFolderAliases(): void { clearFolderAliases(this.db); }
  /** The next send starts a fresh provider conversation seeded with the visible history. */
  requireDigest(chatId: string): void { this.db.prepare('UPDATE chats SET resume_digest = 1 WHERE id = ?').run(chatId); }
  clearDigest(chatId: string): void { this.db.prepare('UPDATE chats SET resume_digest = 0 WHERE id = ?').run(chatId); }
  /** #910: the provider compacted its own thread, so the next message must carry every earlier request (see `askLedger`). */
  requireAsks(chatId: string): void { this.db.prepare('UPDATE chats SET asks_due = 1 WHERE id = ?').run(chatId); }
  needsAsks(chatId: string): boolean { return (this.db.prepare('SELECT asks_due FROM chats WHERE id = ?').get(chatId) as { asks_due: number } | undefined)?.asks_due === 1; }
  clearAsks(chatId: string): void { this.db.prepare('UPDATE chats SET asks_due = 0 WHERE id = ?').run(chatId); }

  private updateChatRaw(id: string, sets: Record<string, unknown>): void {
    const columns: Record<string, string> = { status: 'status', draft: 'draft', error: 'error', title: 'title', providerTurnId:'provider_turn_id', recovery:'recovery' };
    const clauses: string[] = ['updated_at = ?'];
    const values: (string | null)[] = [now()];
    for (const [key, column] of Object.entries(columns)) {
      if (key in sets) { clauses.push(`${column} = ?`); values.push(sets[key] as string | null); }
    }
    this.db.prepare(`UPDATE chats SET ${clauses.join(', ')} WHERE id = ?`).run(...values, id);
  }

  queue(chatId: string): QueuedMessage[] {
    return (this.db.prepare('SELECT * FROM chat_queue WHERE chat_id = ? ORDER BY position').all(chatId) as unknown as QueueRow[]).map(rowToQueued);
  }

  queued(chatId: string, id: string): QueuedMessage | undefined {
    const row = this.db.prepare('SELECT * FROM chat_queue WHERE chat_id = ? AND id = ?').get(chatId, id) as QueueRow | undefined;
    return row ? rowToQueued(row) : undefined;
  }

  /** Append at the tail; 'head' puts a message whose dispatch failed back in front. */
  enqueue(chatId: string, item: QueuedMessage, limit: number, position: 'tail' | 'head' = 'tail'): QueuedMessage {
    return this.tx(() => {
      const row = this.db.prepare('SELECT COUNT(*) AS n, MIN(position) AS lo, MAX(position) AS hi FROM chat_queue WHERE chat_id = ?').get(chatId) as { n: number; lo: number | null; hi: number | null };
      if (row.n >= limit) throw new Error(`At most ${limit} messages can wait in the queue.`);
      if (this.db.prepare('SELECT 1 FROM chat_queue WHERE request_id = ?').get(item.requestId)) throw new Error('This message is already queued.');
      const slot = position === 'head' ? (row.lo ?? 1) - 1 : (row.hi ?? 0) + 1;
      this.db.prepare('INSERT INTO chat_queue (chat_id, id, position, text, request_id, attachment_ids, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(chatId, item.id, slot, item.text, item.requestId, JSON.stringify(item.attachmentIds), item.createdAt);
      this.bumpVersion();
      return item;
    });
  }

  updateQueued(chatId: string, id: string, text: string): QueuedMessage {
    return this.tx(() => {
      if (this.db.prepare('UPDATE chat_queue SET text = ? WHERE chat_id = ? AND id = ?').run(text, chatId, id).changes === 0) throw new Error('This queued message was already sent or removed.');
      this.bumpVersion();
      return this.queued(chatId, id)!;
    });
  }

  removeQueued(chatId: string, id: string): QueuedMessage | undefined {
    return this.tx(() => {
      const item = this.queued(chatId, id);
      if (!item) return undefined;
      this.db.prepare('DELETE FROM chat_queue WHERE chat_id = ? AND id = ?').run(chatId, id);
      this.bumpVersion();
      return item;
    });
  }

  /** Swap with the neighbour; no-op at either end. */
  moveQueued(chatId: string, id: string, direction: 'up' | 'down'): void {
    this.tx(() => {
      const rows = this.db.prepare('SELECT id FROM chat_queue WHERE chat_id = ? ORDER BY position').all(chatId) as { id: string }[];
      const index = rows.findIndex(row => row.id === id);
      if (index < 0) throw new Error('This queued message was already sent or removed.');
      const other = direction === 'up' ? index - 1 : index + 1;
      if (other < 0 || other >= rows.length) return;
      [rows[index], rows[other]] = [rows[other]!, rows[index]!];
      const set = this.db.prepare('UPDATE chat_queue SET position = ? WHERE chat_id = ? AND id = ?');
      rows.forEach((row, i) => set.run(i + 1, chatId, row.id));
      this.bumpVersion();
    });
  }

  /** Crash recovery: any chat still running/stopping was orphaned by a dead process.
   *  `isLocalRoute` names routes that run inside Muster (their work died with the process): those are plainly interrupted,
   *  never "recovery needed", because there is nothing at a provider to ask. */
  /** `waitsOnCard` (#1366): the chat's run was waiting on an approval that is raised again after this start. A local run in that
   *  state did nothing more, so its chat is not told it was cut off: the card is what it waits on. */
  recoverOrphanedRuns(isLocalRoute: (chat: Chat) => boolean = () => false, waitsOnCard: (chatId: string) => boolean = () => false): string[] {
    return this.tx(() => {
      const rows = this.db.prepare("SELECT id FROM chats WHERE status IN ('running', 'stopping')").all() as unknown as { id: string }[];
      for (const { id } of rows) {
        const chat = this.chat(id);
        if (chat && isLocalRoute(chat) && waitsOnCard(id)) {
          this.updateChatRaw(id, { status: 'interrupted', error: null, recovery: null });
        } else if (chat && isLocalRoute(chat)) {
          const reason = 'Muster closed while this was running. Nothing is still running; check the folder for partial changes, then send a new message.';
          this.updateChatRaw(id, { status: 'interrupted', error: reason, recovery: null });
          this.appendItem(id, 'notice', reason, 'interrupted', {kind: 'local-interrupted'});
        } else {
          const recovery: ChatRecovery = {kind:'recovery-needed',retryable:false,reason:'May still be running at the provider · Check status before sending another message.'};
          // Interrupted, not failed: the provider may still finish the turn; RecoveryNotice checks it.
          this.updateChatRaw(id, { status: 'interrupted', error: recovery.reason, recovery:JSON.stringify(recovery) });
          this.appendItem(id, 'notice', recovery.reason, 'recovery-needed', {recovery});
        }
        this.settleSubagentItems(id);
        this.settleToolItems(id);
        this.interruptRunningChildren(id);
      }
      // Every run ended with the previous process: tool rows it left running (in these chats or any other) settle now.
      const settled = this.settleRunningTools();
      if (rows.length > 0 || settled > 0) this.bumpVersion();
      return rows.map((row) => row.id);
    });
  }

  close(): void {
    this.db.close();
  }
}

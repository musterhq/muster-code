import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ServerStore } from './types.ts';
import { SqlServerStore, type Row } from './sql.ts';
import { schema, checkVersion, markMigrated, seedTeamPolicy, VERSION } from './schema.ts';

/** SQLite (WAL) server store. Sync node:sqlite calls behind the async ServerStore contract. */
export class SqliteServerStore extends SqlServerStore {
  readonly kind = 'sqlite' as const;
  private readonly db: DatabaseSync;
  constructor(readonly file: string) {
    super();
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    if (file !== ':memory:') try { chmodSync(file, 0o600); } catch { /* filesystems without modes */ }
    try {
      this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
      this.db.exec('CREATE TABLE IF NOT EXISTS server_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
      const version = this.db.prepare("SELECT value FROM server_meta WHERE key='schema_version'").get()?.value;
      checkVersion(version);
      if (version !== VERSION) {
        this.db.exec(schema(this.kind));
        const cols = this.db.prepare("SELECT name FROM pragma_table_info('invites')").all().map(c => c.name);
        if (!cols.includes('project_id')) this.db.exec('ALTER TABLE invites ADD COLUMN project_id TEXT');
        if (!cols.includes('project_role')) this.db.exec('ALTER TABLE invites ADD COLUMN project_role TEXT');
        this.db.exec(markMigrated);
      }
      // Not a new schema version: an older server ignores this column, so going back to one still works.
      if (!this.db.prepare("SELECT name FROM pragma_table_info('api_tokens')").all().some(c => c.name === 'device')) this.db.exec('ALTER TABLE api_tokens ADD COLUMN device TEXT');
      this.db.exec(seedTeamPolicy);
      this.db.exec('CREATE INDEX IF NOT EXISTS chat_owners_user ON chat_owners(user_id)');
      this.db.exec('CREATE INDEX IF NOT EXISTS automation_owners_user ON automation_owners(user_id)');
      this.db.exec('COMMIT');
    } catch (error) { this.db.close(); throw error; }
  }
  protected async get(sql: string, ...args: unknown[]) { return this.db.prepare(sql).get(...(args as never[])) as Row | undefined; }
  protected async all(sql: string, ...args: unknown[]) { return this.db.prepare(sql).all(...(args as never[])) as Row[]; }
  protected async run(sql: string, ...args: unknown[]) { return Number(this.db.prepare(sql).run(...(args as never[])).changes); }
  async close(): Promise<void> { this.db.close(); }
}

/** The default path needs neither a database service nor the PostgreSQL driver at runtime. */
export async function openServerStore(location: string): Promise<ServerStore> {
  if (/^postgres(ql)?:\/\//i.test(location)) {
    const { PostgresServerStore } = await import('./postgres.ts');
    return PostgresServerStore.open(location);
  }
  if (/^\w+:\/\//.test(location) && !location.startsWith('sqlite:')) throw new Error('Unsupported server database scheme.');
  return new SqliteServerStore(location.replace(/^sqlite:/, ''));
}

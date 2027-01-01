import { createHash } from 'node:crypto';
import { Pool } from 'pg';
import { HostedTasks, taskSchema } from './hosted-tasks.ts';
import { HostedWorkers } from './hosted-workers.ts';
import { AlwaysOn } from './hosted-always-on.ts';
import { checkVersion, markMigrated, schema, seedTeamPolicy, VERSION } from './schema.ts';
import { SqlServerStore, type Row } from './sql.ts';

function bind(sql: string) {
  let i = 0;
  return sql.replaceAll('?', () => `$${++i}`);
}

/** What the task tables' DDL looked like when it last ran. Re-running it on every start takes ACCESS EXCLUSIVE locks (ALTER TABLE, DROP TRIGGER) even when nothing changes. */
const TASK_SCHEMA_KEY = 'task_schema_fingerprint';
const taskSchemaFingerprint = createHash('sha256').update(taskSchema).digest('hex');
const SCHEMA_LOCK_MS = 20_000;

export class PostgresServerStore extends SqlServerStore {
  readonly kind = 'postgres' as const;
  readonly hostedTasks: HostedTasks;
  readonly hostedWorkers: HostedWorkers;
  readonly alwaysOn: AlwaysOn;
  private constructor(private readonly pool: Pool) { super(); this.hostedTasks = new HostedTasks(pool); this.hostedWorkers = new HostedWorkers(pool, this.hostedTasks); this.alwaysOn = new AlwaysOn(pool, this.hostedTasks, id => this.userById(id)); }

  /** `lockTimeoutMs` bounds how long a schema change may wait for another session's lock (tests only; the default is 20 s). */
  static async open(connectionString: string, options: { lockTimeoutMs?: number } = {}) {
    const pool = new Pool({ connectionString, max: 8, connectionTimeoutMillis: 10_000, allowExitOnIdle: true });
    // Idle sockets are evicted by pg. Never log a driver exception with connection details.
    pool.on('error', () => console.warn('A PostgreSQL connection was lost.'));
    // The pool listens for errors only on idle clients. A client checked out for a transaction has no listener, so when PostgreSQL goes away
    // mid-transaction (a restart or crash), pg's 'error' event was unhandled and ended the server process. The query in flight is still rejected
    // and the broken client is discarded on release; the pool opens new connections once PostgreSQL is back.
    pool.on('connect', client => client.on('error', () => undefined));
    try {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // A backup holds a snapshot transaction and pg_dump queues behind any pending ACCESS EXCLUSIVE request, so a schema change that waits on the
        // backup while pg_dump waits on the schema change never ends, and meanwhile every read of that table queues behind it. Give up instead.
        await client.query(`SET LOCAL lock_timeout = '${Math.max(1, Math.floor(options.lockTimeoutMs ?? SCHEMA_LOCK_MS))}ms'`);
        await client.query("SELECT pg_advisory_xact_lock(hashtext('muster.server.schema'))");
        await client.query('CREATE TABLE IF NOT EXISTS server_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
        const version = (await client.query("SELECT value FROM server_meta WHERE key='schema_version'")).rows[0]?.value;
        checkVersion(version);
        if (version !== VERSION) {
          await client.query(schema('postgres'));
          await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS users_username_folded ON users(lower(username));
            ALTER TABLE invites ADD COLUMN IF NOT EXISTS project_id TEXT, ADD COLUMN IF NOT EXISTS project_role TEXT;`);
          await client.query(markMigrated);
        }
        // Not a new schema version: an older server ignores this column, so going back to one still works. Looked up first, so a normal start takes no table lock.
        if (!(await client.query("SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='api_tokens' AND column_name='device'")).rowCount) await client.query('ALTER TABLE api_tokens ADD COLUMN IF NOT EXISTS device TEXT');
        await client.query(seedTeamPolicy);
        if ((await client.query('SELECT value FROM server_meta WHERE key=$1', [TASK_SCHEMA_KEY])).rows[0]?.value !== taskSchemaFingerprint) {
          await client.query(taskSchema);
          await client.query('INSERT INTO server_meta(key,value) VALUES ($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [TASK_SCHEMA_KEY, taskSchemaFingerprint]);
        }
        await client.query('CREATE INDEX IF NOT EXISTS chat_owners_user ON chat_owners(user_id)');
        await client.query('CREATE INDEX IF NOT EXISTS automation_owners_user ON automation_owners(user_id)');
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally { client.release(); }
      return new PostgresServerStore(pool);
    } catch (error) {
      await pool.end();
      if ((error as { code?: string }).code === '55P03') throw new Error('The database schema is locked by another session, most likely a backup in progress. Nothing was changed; try again when it has finished.');
      throw new Error('Cannot open PostgreSQL. Check connectivity, TLS, permissions and server schema version.');
    }
  }
  protected async all(sql: string, ...args: unknown[]): Promise<Row[]> { return (await this.pool.query(bind(sql), args)).rows; }
  protected async get(sql: string, ...args: unknown[]): Promise<Row | undefined> { return (await this.all(sql, ...args))[0]; }
  protected async run(sql: string, ...args: unknown[]): Promise<number> { return (await this.pool.query(bind(sql), args)).rowCount ?? 0; }
  async close() { await this.pool.end(); }
}

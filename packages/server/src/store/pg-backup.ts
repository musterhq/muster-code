import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, createReadStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Client } from 'pg';
import { AuditLog, canonical } from '../audit.ts';
import { VERSION } from '../version.ts';

/*
 * Backup and restore of the whole hosted PostgreSQL organisation with pg_dump / pg_restore.
 *
 * Backup: one REPEATABLE READ snapshot is exported and both the manifest (row counts, content hashes, audit head) and pg_dump read it, so a
 * writer that keeps appending cannot make the two disagree. The dump is every table in the public schema, so a table added later is covered
 * without editing a list here. Secrets are stored hashed (sessions, tokens, invites, worker keys) or encrypted (the `secrets` table; its key is
 * not in the database), so the dump holds no plaintext credential.
 *
 * Restore: the manifest's own checksum, the dump's size and SHA-256 and the dump's table of contents are checked first. The target must have no
 * tables at all. pg_restore runs as one transaction, then the restored rows are compared with the manifest and the audit chain is verified; any
 * mismatch clears what was restored (the target had no tables before) and fails. Only after that does restore make the server safe to start:
 * every live lease is expired (a restored lease must not look as if a worker is still holding it), every session is revoked unless asked
 * otherwise, and one `server.restore` entry is appended to the audit chain.
 */

const run = promisify(execFile);
export class BackupError extends Error {}
const fail = (message: string): never => { throw new BackupError(message); };

export interface BackupManifest {
  format: 1; createdAt: string; muster: string; schemaVersion: string | null; pgDump: string;
  dumpFile: 'database.dump'; dumpBytes: number; dumpSha256: string;
  tables: Record<string, number>;
  history: { rows: number; hash: string | null }; usage: { rows: number; hash: string | null };
  audit: { entries: number; head: string | null };
  /** One-way fingerprint of the server key that signed this database's chains (see keyFingerprint in audit.ts). Not the key; it only lets a restore say "wrong key" before it touches anything. Absent on older backups. */
  keyFingerprint?: string | null;
  manifestSha256: string;
}
export interface RestoreReport { ok: true; tablesVerified: number; leasesExpired: number; sessionsRevoked: number; tokensRevoked: number; workersRevoked: number; invitesRevoked: number; auditEntries: number; ms: number; dumpSha256: string }

const MANIFEST = 'database.manifest.json';
const DUMP = 'database.dump';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
/** Tamper-evidence for accidents and hand edits, not authentication: there is no signing key here. */
export const sealManifest = (m: BackupManifest): BackupManifest => { const { manifestSha256: _drop, ...body } = m; return { ...body, manifestSha256: sha(canonical(body)) } as BackupManifest; };

/** pg tools read the connection from the environment, so a password never appears on a command line. */
function connectionEnv(url: string): NodeJS.ProcessEnv {
  let u: URL;
  try { u = new URL(url); } catch { return fail('The database location is not a valid PostgreSQL URL.'); }
  const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, LC_ALL: 'C' };
  const socket = u.searchParams.get('host');
  env.PGHOST = socket ?? decodeURIComponent(u.hostname);
  if (u.port) env.PGPORT = u.port;
  if (u.username) env.PGUSER = decodeURIComponent(u.username);
  if (u.password) env.PGPASSWORD = decodeURIComponent(u.password);
  const database = decodeURIComponent(u.pathname.replace(/^\//, ''));
  if (database) env.PGDATABASE = database;
  for (const [param, name] of [['sslmode', 'PGSSLMODE'], ['sslrootcert', 'PGSSLROOTCERT'], ['sslcert', 'PGSSLCERT'], ['sslkey', 'PGSSLKEY']] as const) { const v = u.searchParams.get(param); if (v) env[name] = v; }
  return env;
}
/** Never repeat a connection string or credential in a message. */
const clean = (text: string) => text.replace(/postgres(ql)?:\/\/\S+/gi, '[database url]').replace(/password[^\n]*/gi, '[redacted]').trim().split('\n').slice(0, 3).join(' ').slice(0, 300);
async function tool(name: string, args: string[], env: NodeJS.ProcessEnv): Promise<string> {
  try { return (await run(name, args, { env, maxBuffer: 16 << 20 })).stdout; }
  catch (e) {
    const err = e as NodeJS.ErrnoException & { stderr?: string };
    if (err.code === 'ENOENT') return fail(`${name} is not installed or not on PATH. Install the PostgreSQL client tools (the same major version as the server).`);
    return fail(`${name} failed: ${clean(err.stderr || err.message)}`);
  }
}
const sha256File = (file: string) => new Promise<string>((resolve, reject) => {
  const hash = createHash('sha256'); const stream = createReadStream(file);
  stream.on('data', c => hash.update(c)); stream.on('error', reject); stream.on('end', () => resolve(hash.digest('hex')));
});
const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;

/** Counts, content hashes and the audit head, all read from whatever snapshot the client is in. */
async function measure(db: Client) {
  const names = (await db.query("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY 1")).rows.map(r => String(r.tablename));
  const tables: Record<string, number> = {};
  for (const name of names) tables[name] = Number((await db.query(`SELECT count(*) AS n FROM ${quote(name)}`)).rows[0].n);
  const hash = async (table: string, query: string) => names.includes(table)
    ? { rows: tables[table]!, hash: ((await db.query(query)).rows[0]?.h as string | null) ?? null } : { rows: 0, hash: null };
  const history = await hash('hosted_task_history', `SELECT md5(string_agg(concat_ws('|',org_id,project_id,task_id,revision,actor,record::text),E'\\n' ORDER BY org_id,project_id,task_id,revision)) AS h FROM hosted_task_history`);
  const usage = await hash('hosted_task_usage', `SELECT md5(string_agg(concat_ws('|',org_id,project_id,task_id,lease_id,request_id,cost_micro,payload::text),E'\\n' ORDER BY org_id,project_id,task_id,lease_id,request_id)) AS h FROM hosted_task_usage`);
  const audit = names.includes('audit') ? { entries: tables.audit!, head: ((await db.query('SELECT hash FROM audit ORDER BY seq DESC LIMIT 1')).rows[0]?.hash as string | undefined) ?? null } : { entries: 0, head: null };
  const schemaVersion = names.includes('server_meta') ? ((await db.query("SELECT value FROM server_meta WHERE key='schema_version'")).rows[0]?.value as string | undefined) ?? null : null;
  return { tables, history, usage, audit, schemaVersion };
}

export async function backupDatabase(url: string, dir: string, options: { keyFingerprint?: string | null } = {}): Promise<BackupManifest> {
  const env = connectionEnv(url);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { chmodSync(dir, 0o700); } catch { /* best effort */ }
  const db = new Client({ connectionString: url });
  // PostgreSQL going away mid-backup rejects the query in flight; without a listener pg's 'error' event would end the server process too.
  db.on('error', () => undefined);
  try { await db.connect(); } catch { return fail('Cannot connect to PostgreSQL for the backup. Check the address, credentials and TLS settings.'); }
  const dump = join(dir, DUMP), tmp = `${dump}.partial`;
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const snapshot = String((await db.query('SELECT pg_export_snapshot() AS s')).rows[0].s);
    const measured = await measure(db);
    if (!measured.tables.users) fail('This database holds no Muster server data.');
    const version = (await tool('pg_dump', ['--version'], env)).trim();
    await tool('pg_dump', ['--format=custom', '--no-owner', '--no-privileges', `--snapshot=${snapshot}`, '--file', tmp], env);
    chmodSync(tmp, 0o600);
    const dumpSha256 = await sha256File(tmp);
    renameSync(tmp, dump);
    const manifest = sealManifest({ format: 1, createdAt: new Date().toISOString(), muster: VERSION, schemaVersion: measured.schemaVersion, pgDump: version, dumpFile: DUMP,
      dumpBytes: statSync(dump).size, dumpSha256, tables: measured.tables, history: measured.history, usage: measured.usage, audit: measured.audit,
      ...(options.keyFingerprint ? { keyFingerprint: options.keyFingerprint } : {}), manifestSha256: '' });
    const manifestTmp = join(dir, `${MANIFEST}.partial`);
    writeFileSync(manifestTmp, JSON.stringify(manifest, null, 2) + '\n', { mode: 0o600 });
    renameSync(manifestTmp, join(dir, MANIFEST));
    return manifest;
  } catch (e) { rmSync(tmp, { force: true }); throw e; }
  finally { await db.query('ROLLBACK').catch(() => undefined); await db.end().catch(() => undefined); }
}

const WRONG_KEY = 'This backup was made under a different server secret key than the one on this server (or no key is set here), so its secrets cannot be read and its signed audit log cannot be verified. Put the original keys/secret.key (and the two chain anchor files) in place, or set MUSTER_SERVER_SECRET_KEY to the original key, and restore again. Nothing was restored.';

/** Everything about a backup that can be checked without a target database: the manifest's own checksum, the dump's size and SHA-256, and that pg_restore can read its table of contents. Returns the manifest. */
export async function checkBackup(dir: string): Promise<BackupManifest> {
  const env = connectionEnv('postgres://localhost/postgres');
  const manifest = readManifest(dir);
  const dump = join(dir, DUMP);
  if (!existsSync(dump)) return fail('The backup has no dump file (database.dump).');
  if (statSync(dump).size !== manifest.dumpBytes || await sha256File(dump) !== manifest.dumpSha256)
    return fail('The dump does not match its checksum: it is damaged, incomplete or was replaced. Nothing was restored.');
  await tool('pg_restore', ['--list', dump], env).catch(() => fail('The dump cannot be read by pg_restore: it is damaged or incomplete. Nothing was restored.'));
  return manifest;
}

function readManifest(dir: string): BackupManifest {
  const file = join(dir, MANIFEST);
  if (!existsSync(file)) return fail('The backup has no manifest (database.manifest.json). It cannot be checked, so it is not restored.');
  let m: BackupManifest;
  try { m = JSON.parse(readFileSync(file, 'utf8')) as BackupManifest; } catch { return fail('The manifest is damaged (not valid JSON).'); }
  if (!m || typeof m !== 'object' || m.format !== 1 || sealManifest(m).manifestSha256 !== m.manifestSha256) return fail('The manifest was edited or is damaged: its own checksum does not match.');
  if (m.dumpFile !== DUMP || !m.tables || typeof m.tables !== 'object') return fail('The manifest is not a Muster database manifest.');
  return m;
}

async function wipe(url: string) {
  const db = new Client({ connectionString: url });
  try {
    await db.connect();
    for (const r of (await db.query("SELECT tablename FROM pg_tables WHERE schemaname='public'")).rows) await db.query(`DROP TABLE IF EXISTS ${quote(String(r.tablename))} CASCADE`);
    for (const r of (await db.query(`SELECT p.oid::regprocedure AS f FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
      AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid=p.oid AND d.deptype='e')`)).rows) await db.query(`DROP FUNCTION IF EXISTS ${r.f} CASCADE`);
  } finally { await db.end().catch(() => undefined); }
}

export async function restoreDatabase(url: string, dir: string, options: { keepSessions?: boolean; /** Fingerprint of the key this server holds; a backup made under another key is refused before anything is touched. */ keyFingerprint?: string | null; /** How to open the audit log of the restored database (with the server key); without it a signed log cannot be checked. */ openAudit?: (store: import('./types.ts').ServerStore) => AuditLog } = {}): Promise<RestoreReport> {
  const started = Date.now();
  const env = connectionEnv(url);
  // 1. Everything that can be checked without touching the target.
  const manifest = await checkBackup(dir);
  const dump = join(dir, DUMP);
  if (manifest.keyFingerprint && options.keyFingerprint && manifest.keyFingerprint !== options.keyFingerprint) return fail(WRONG_KEY);
  // 2. The target must be an empty database: a restore never merges into, or replaces, an organisation.
  const probe = new Client({ connectionString: url });
  try { await probe.connect(); } catch { return fail('Cannot connect to the target PostgreSQL database. Check the address, credentials and TLS settings.'); }
  try {
    const count = Number((await probe.query("SELECT count(*) AS n FROM pg_tables WHERE schemaname='public'")).rows[0].n);
    if (count > 0) fail(`The target database is not empty (${count} tables already exist). Restore into a new, empty database; nothing was changed.`);
  } finally { await probe.end().catch(() => undefined); }
  // 3. One transaction: all of it or none of it.
  await tool('pg_restore', ['--single-transaction', '--exit-on-error', '--no-owner', '--no-privileges', '--dbname', env.PGDATABASE ?? 'postgres', dump], env);
  // 4. Compare what arrived with what the backup says it holds; undo everything if it is not the same.
  const check = new Client({ connectionString: url });
  await check.connect();
  let measured: Awaited<ReturnType<typeof measure>>;
  try { measured = await measure(check); } finally { await check.end().catch(() => undefined); }
  const differences: string[] = [];
  for (const name of new Set([...Object.keys(manifest.tables), ...Object.keys(measured.tables)])) if (manifest.tables[name] !== measured.tables[name]) differences.push(`${name} rows`);
  if (manifest.history.hash !== measured.history.hash) differences.push('task history content');
  if (manifest.usage.hash !== measured.usage.hash) differences.push('cost rows content');
  if (manifest.audit.head !== measured.audit.head) differences.push('audit head');
  if (differences.length) { await wipe(url); return fail(`The restored data does not match the manifest (${differences.slice(0, 4).join(', ')}). The restore was undone and the target is empty again.`); }
  // 5. Make it safe to start, and put the restore itself on the record.
  const { openServerStore } = await import('./sqlite.ts');
  const store = await openServerStore(url);
  try {
    const audit = options.openAudit ? options.openAudit(store) : new AuditLog(store);
    const chain = await audit.verify();
    if (!chain.ok) {
      await store.close(); await wipe(url);
      // A signed chain that cannot be checked is almost always the wrong or a missing key: say so, rather than only "broken".
      const keyProblem = /signature|no key was given|signed with the server key/i.test(chain.reason ?? '');
      return fail(keyProblem ? `${WRONG_KEY} The restore was undone and the target is empty again.`
        : `The audit chain of the backup does not verify (entry ${chain.brokenAt}). The restore was undone and the target is empty again.`);
    }
    const db = new Client({ connectionString: url });
    await db.connect();
    let leasesExpired = 0, sessionsRevoked = 0, tokensRevoked = 0, workersRevoked = 0, invitesRevoked = 0;
    try {
      await db.query('BEGIN');
      leasesExpired = (await db.query('UPDATE hosted_task_leases SET expires_at=clock_timestamp() WHERE NOT completed AND expires_at>clock_timestamp()')).rowCount ?? 0;
      if (!options.keepSessions) sessionsRevoked = (await db.query("UPDATE sessions SET revoked_at=to_char(now() at time zone 'utc','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') WHERE revoked_at IS NULL")).rowCount ?? 0;
      // A dump can be older than a revocation: a token or worker key that was revoked after it was taken would come back valid. So none of them
      // survives a restore. Sessions are the only credential an operator may keep (--keep-sessions); people sign in again, and tokens and worker keys are issued again.
      tokensRevoked = (await db.query("UPDATE api_tokens SET revoked_at=to_char(now() at time zone 'utc','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') WHERE revoked_at IS NULL")).rowCount ?? 0;
      const workers = (await db.query('UPDATE hosted_workers SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL RETURNING service_user_id')).rows;
      workersRevoked = workers.length;
      if (workers.length) await db.query("UPDATE users SET status='revoked' WHERE id=ANY($1::text[])", [workers.map(r => String(r.service_user_id))]);
      // An invitation is a credential too: one withdrawn after the dump would be open again, and a link that was only ever meant for one person
      // would work for whoever holds it. Open invitations (people and agents) are closed; an admin sends new ones.
      const stamp = "to_char(now() at time zone 'utc','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')";
      invitesRevoked = ((await db.query(`UPDATE invites SET revoked_at=${stamp} WHERE revoked_at IS NULL AND used_at IS NULL`)).rowCount ?? 0)
        + ((await db.query(`UPDATE agent_invites SET revoked_at=${stamp} WHERE revoked_at IS NULL AND used_at IS NULL`)).rowCount ?? 0);
      await db.query('COMMIT');
    } catch (e) { await db.query('ROLLBACK').catch(() => undefined); throw e; } finally { await db.end().catch(() => undefined); }
    await audit.append({ actor: 'system:restore', action: 'server.restore', target: `backup:${manifest.dumpSha256.slice(0, 16)}`,
      detail: { backupCreatedAt: manifest.createdAt, leasesExpired, sessionsRevoked, sessionsKept: !!options.keepSessions, revokedApi: tokensRevoked, revokedWorkers: workersRevoked, revokedInvites: invitesRevoked, auditEntries: manifest.audit.entries, tables: Object.keys(manifest.tables).length } });
    return { ok: true, tablesVerified: Object.keys(manifest.tables).length, leasesExpired, sessionsRevoked, tokensRevoked, workersRevoked, invitesRevoked, auditEntries: manifest.audit.entries + 1, ms: Date.now() - started, dumpSha256: manifest.dumpSha256 };
  } finally { await store.close().catch(() => undefined); }
}

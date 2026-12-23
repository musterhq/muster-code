/**
 * The administrator's readiness check (Settings › Server). A pure builder over facts the server already holds, so it can be tested without a
 * server and cannot leak anything it is not handed: no file paths, keys, tokens or connector secrets ever enter `ReadinessInput`.
 * `muster-server doctor` checks the same things from the command line against the data folder; this is the version a signed-in admin
 * can run from the web UI against the live server.
 */
export type ReadinessStatus = 'ok' | 'warn' | 'fail';
export interface ReadinessCheck { id: string; name: string; status: ReadinessStatus; detail: string }
export interface ReadinessReport { ok: boolean; checkedAt: string; checks: ReadinessCheck[] }
export interface ReadinessInput {
  store: 'sqlite' | 'postgres'; runtimeRunning: boolean; tls: boolean; host: string; publicUrl: string | null | undefined; activeOwners: number;
  audit: { ok: boolean; entries: number; brokenAt: number | null };
  policy: { status: string; mode: string; rules: number; reason?: string } | null;
  connectors: Array<{ name: string; enabled: boolean; state: string; lastError: string | null }>;
  /** Null when this server has no PostgreSQL task storage. */
  workers: Array<{ name: string; status: string; revokedAt: string | null; expiresAt: string; lastSeen: string | null; sandbox?: string | null; /** How the worker says its commands are confined: macos, bwrap, off, unavailable, or null for a worker that predates the report. */ }> | null;
  /** Null when the runtime's backups cannot be read (the runtime is stopped). */
  backups: { enabled: boolean; intervalHours: number; lastAt: string | null; lastError: string | null; running: boolean } | null;
  /** PostgreSQL backups taken from this server (null/absent when it is not a PostgreSQL server). `keyFilesMissing` names key files this server does not have; it never carries a path. */
  pgBackups?: { count: number; newestVerifiedAt: string | null; lastError: string | null; pendingRestore: string | null; keyFilesMissing: string[]; keep: number; schedule?: { enabled: boolean; intervalHours: number; lastRunAt: string | null } } | null;
  now: number;
}
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);
/** A failure text can name a folder on the server; the page shows what went wrong, never where the server keeps its files. */
const safe = (text: string): string => text.replace(/(?:[A-Za-z]:)?(?:[\\/][\w.@ -]+){2,}[\\/]?/g, '…').slice(0, 200);
const HOUR = 3_600_000;
const PLURAL = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function buildReadiness(input: ReadinessInput): ReadinessReport {
  const checks: ReadinessCheck[] = [];
  const add = (id: string, name: string, status: ReadinessStatus, detail: string) => checks.push({ id, name, status, detail });

  add('runtime', 'Agent runtime', input.runtimeRunning ? 'ok' : 'fail', input.runtimeRunning ? 'Running.' : 'Stopped: chats and tickets cannot start until it is back.');
  add('storage', 'Storage', input.store === 'postgres' ? 'ok' : 'warn',
    input.store === 'postgres' ? 'PostgreSQL holds accounts, tickets and the audit log.' : 'SQLite on this machine. Hosted tickets and workers need PostgreSQL task storage.');
  add('owner', 'Owner account', input.activeOwners > 0 ? 'ok' : 'fail', input.activeOwners > 0 ? `${PLURAL(input.activeOwners, 'active owner')}.` : 'No active owner: nobody can administer this server.');
  const https = input.tls || /^https:\/\//i.test(input.publicUrl ?? '');
  add('https', 'HTTPS', https ? 'ok' : LOOPBACK.has(input.host) ? 'warn' : 'fail',
    https ? 'People reach this server over HTTPS.' : LOOPBACK.has(input.host)
      ? 'No public HTTPS address is set. Put this server behind HTTPS before other people sign in.' : 'Open to the network without HTTPS: sign-ins and sessions can be read in transit.');
  add('audit', 'Audit log', input.audit.ok ? 'ok' : 'fail', input.audit.ok ? `${PLURAL(input.audit.entries, 'entry', 'entries')} verified.` : `The chain is broken at entry ${input.audit.brokenAt ?? 'unknown'}: do not trust history after it.`);
  if (!input.policy) add('policy', 'Unattended tool rules', 'warn', 'The rule table is not available on this server.');
  else if (input.policy.status !== 'ok') add('policy', 'Unattended tool rules', 'fail', `The rule table is ${input.policy.status === 'missing' ? 'missing' : 'unreadable'}${input.policy.reason ? ` (${input.policy.reason})` : ''}: runs nobody is watching are refused until you save a rule list.`);
  else if (input.policy.mode === 'dry-run') add('policy', 'Unattended tool rules', 'warn', `Dry run: ${PLURAL(input.policy.rules, 'rule')} are logged but not enforced.`);
  else add('policy', 'Unattended tool rules', 'ok', `Enforced, with ${PLURAL(input.policy.rules, 'rule of your own', 'rules of your own')} and the built-in defaults.`);
  const broken = input.connectors.filter(c => c.enabled && (c.state === 'down' || c.state === 'unauth'));
  add('channels', 'Channels', broken.length ? 'fail' : 'ok', broken.length ? `Not working: ${broken.map(c => `${c.name}${c.lastError ? ` (${safe(c.lastError)})` : ''}`).join(', ')}.` : input.connectors.length ? `${PLURAL(input.connectors.length, 'channel')} connected.` : 'None set up.');
  if (input.workers) {
    const live = input.workers.filter(w => !w.revokedAt && Date.parse(w.expiresAt) > input.now && w.status === 'active');
    const heard = live.filter(w => w.lastSeen && input.now - Date.parse(w.lastSeen) < 10 * 60_000);
    add('workers', 'Workers', live.length === 0 ? 'warn' : heard.length === 0 ? 'warn' : 'ok',
      live.length === 0 ? 'No active worker: hosted tickets will wait.' : heard.length === 0 ? `${PLURAL(live.length, 'active worker')}, none heard from in the last 10 minutes.` : `${heard.length} of ${PLURAL(live.length, 'active worker')} heard from in the last 10 minutes.`);
    if (live.length) {
      const WAYS: Record<string, string> = { macos: 'macOS sandbox', bwrap: 'Linux sandbox (bubblewrap)' };
      const bare = live.filter(w => w.sandbox === 'off'), unknown = live.filter(w => !w.sandbox || w.sandbox === 'unavailable');
      if (bare.length) add('worker-sandbox', 'Worker sandbox', 'warn', `${bare.map(w => w.name).join(', ')} ${bare.length === 1 ? 'runs' : 'run'} commands without a sandbox, by the operator's choice: those commands can reach everything that worker can. Start ${bare.length === 1 ? 'it' : 'them'} without --sandbox off to confine them.`);
      else if (unknown.length) add('worker-sandbox', 'Worker sandbox', 'warn', `${unknown.map(w => w.name).join(', ')} ${unknown.length === 1 ? 'has' : 'have'} not reported a working sandbox (an older worker, or no sandbox tool on its machine). Update it or install the sandbox tool.`);
      else add('worker-sandbox', 'Worker sandbox', 'ok', `Worker commands are sandboxed (${[...new Set(live.map(w => WAYS[w.sandbox as string] ?? w.sandbox as string))].join(', ')}).`);
    }
  }
  const b = input.backups;
  if (!b) add('backups', 'Backups', 'warn', 'Backup status is unavailable while the runtime is stopped.');
  else if (b.lastError) add('backups', 'Backups', 'fail', `The last backup failed: ${safe(b.lastError)}`);
  else if (!b.enabled) add('backups', 'Backups', 'warn', 'Automatic backups are off.');
  else if (!b.lastAt) add('backups', 'Backups', 'warn', 'No backup has been made yet.');
  else if (input.now - Date.parse(b.lastAt) > 2 * b.intervalHours * 3_600_000) add('backups', 'Backups', 'warn', `The last backup is older than two backup intervals (${new Date(b.lastAt).toISOString().slice(0, 16).replace('T', ' ')} UTC).`);
  else add('backups', 'Backups', 'ok', `Last backup ${new Date(b.lastAt).toISOString().slice(0, 16).replace('T', ' ')} UTC, every ${b.intervalHours} hours.`);
  if (input.store === 'postgres') {
    const pg = input.pgBackups;
    if (!pg) add('database-backup', 'PostgreSQL backup', 'warn', 'Back up PostgreSQL itself with muster-server backup and test a restore. This page cannot verify that.');
    else if (pg.lastError) add('database-backup', 'PostgreSQL backup', 'fail', `The last PostgreSQL backup failed: ${safe(pg.lastError)}`);
    else if (!pg.newestVerifiedAt) add('database-backup', 'PostgreSQL backup', 'warn', 'No verified PostgreSQL backup yet. Take one in Settings › Server backups, then test a restore on a spare database.');
    else if (input.now - Date.parse(pg.newestVerifiedAt) > 2 * 86_400_000) add('database-backup', 'PostgreSQL backup', 'warn', `The newest verified PostgreSQL backup is from ${new Date(pg.newestVerifiedAt).toISOString().slice(0, 16).replace('T', ' ')} UTC, more than two days ago.`);
    else add('database-backup', 'PostgreSQL backup', 'ok', `${PLURAL(pg.count, 'backup')} on disk (newest verified ${new Date(pg.newestVerifiedAt).toISOString().slice(0, 16).replace('T', ' ')} UTC); the newest ${pg.keep} verified are kept.${pg.pendingRestore ? ' One is marked for restore.' : ''}`);
    // Automatic backups are off unless an administrator turns them on, so a hosted server that never did has no backup unless someone remembers.
    const sch = pg?.schedule;
    if (sch) {
      if (!sch.enabled) add('backup-schedule', 'Automatic PostgreSQL backups', 'warn', 'Automatic PostgreSQL backups are off. Turn them on in Settings › Server backups so the database is backed up without anyone having to remember.');
      else if (!sch.lastRunAt || input.now - Date.parse(sch.lastRunAt) > 2 * sch.intervalHours * HOUR) add('backup-schedule', 'Automatic PostgreSQL backups', 'warn', `Automatic backups are on (every ${PLURAL(sch.intervalHours, 'hour')}) but ${sch.lastRunAt ? `the last backup is older than two intervals (${new Date(sch.lastRunAt).toISOString().slice(0, 16).replace('T', ' ')} UTC)` : 'none has been made yet'}.`);
      else add('backup-schedule', 'Automatic PostgreSQL backups', 'ok', `On, every ${PLURAL(sch.intervalHours, 'hour')}.`);
    }
    // The dump never holds the secret key or the chain anchors, so a backup alone cannot rebuild this server. This stays a warning until the operator has stored them elsewhere.
    add('backup-keys', 'Key material for restore', 'warn', `Key material is not included in backups: the secret key and the two chain anchor files must be saved separately.${pg?.keyFilesMissing.length ? ` This server does not currently have: ${pg.keyFilesMissing.join(', ')}.` : ''} Without the original key a restored server cannot read its secrets or verify its audit log.`);
  }
  return { ok: checks.every(c => c.status !== 'fail'), checkedAt: new Date(input.now).toISOString(), checks };
}

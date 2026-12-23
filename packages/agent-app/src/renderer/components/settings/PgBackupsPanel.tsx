import React, { useCallback, useEffect, useState } from 'react';
import { DatabaseBackup } from 'lucide-react';
import type { ServerBridge } from '../../webHost.ts';
import { agoLabel, exactTime } from '../../relativeTime';
import { StateChip } from '../HubParts';
import { formatBytes } from './sections';
import { useServerAction } from './serverAction';

/**
 * Settings › Server › PostgreSQL backups (administrators only, 13-1276): the server's own account and task database, which the scheduled
 * backups above do not cover. "Back up now" runs the same checksummed dump as the server command; the list shows each one with its size and
 * checksum. Restore is deliberately not a button: it needs a stopped server and an empty database, so this panel only explains the command.
 * Everything shown is what `server.backup.pg.status` answers: names, sizes and checksums, never file contents, keys or the database address.
 */
export interface PgBackupEntry { name: string; createdAt: string; bytes: number; sha256: string; tables: number; auditEntries: number; verified: boolean }
export interface PgBackupStatus {
  directory: string; running: boolean; lastRunAt: string | null; lastError: string | null; backups: PgBackupEntry[];
  keys: { included: false; saveSeparately: { name: string; why: string; present: boolean }[] };
  restore: { command: string; stopFirst: string; restoreWith: string[] };
}
const errorText = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
const valid = (v: unknown): v is PgBackupStatus => !!v && typeof v === 'object' && Array.isArray((v as PgBackupStatus).backups) && Array.isArray((v as PgBackupStatus).keys?.saveSeparately) && typeof (v as PgBackupStatus).restore?.command === 'string';

export function PgBackupsPanel({ server }: { server: ServerBridge }): React.ReactElement | null {
  const [status, setStatus] = useState<PgBackupStatus | null>(null), [error, setError] = useState(''), [done, setDone] = useState(''), [offered, setOffered] = useState(true);
  const { busy, guarded } = useServerAction();
  const load = useCallback((keepError = false) => server.invoke<PgBackupStatus>('server.backup.pg.status').then(r => { if (valid(r)) { setStatus(r); if (!keepError) setError(''); } else setOffered(false); }, e => { const text = errorText(e); if (/PostgreSQL server/i.test(text)) setOffered(false); else setError(text); }), [server]);
  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const run = () => void guarded(async () => {
    setDone('');
    try {
      const made = await server.invoke<{ name: string; bytes: number; sha256: string; status?: PgBackupStatus }>('server.backup.pg.run');
      setDone(`Backed up ${formatBytes(made.bytes)}. Checksum ${String(made.sha256).slice(0, 12)}…`); setError('');
      if (valid(made.status)) setStatus(made.status); else await load();
    } catch (cause) { setError(errorText(cause)); await load(true); }
  });
  if (!offered) return null;
  return <section aria-label="PostgreSQL backups" id="server-pg-backups" tabIndex={-1}>
    <h3 className="preference-group-title">PostgreSQL backups</h3>
    <div className="preference-group"><div className="preference-row"><span className="preference-copy"><strong>Back up the server database</strong>
      <span>{status?.lastRunAt ? `Last backup ${agoLabel(status.lastRunAt)}.` : status ? 'No backup yet.' : 'Checking…'} A checked copy of the accounts, tasks, files and audit log. People can keep working while it runs.</span></span>
      <span className="preference-control"><button type="button" className="settings-button secondary" disabled={busy || !status || status.running} onClick={run}><DatabaseBackup size={13} aria-hidden="true"/> Back up now</button></span></div></div>
    {done && <p className="project-edit-hint ws-settings-hint" role="status">{done}</p>}
    {status?.lastError && <p className="project-edit-hint ws-settings-hint" role="status" data-tone="warn">The last attempt failed: {status.lastError}</p>}
    {status && status.backups.length > 0 && <table className="server-table server-table-wide"><thead><tr><th>Backup</th><th>Size</th><th>Checksum</th><th>Check</th></tr></thead>
      <tbody>{status.backups.map(b => <tr key={b.name} data-backup={b.name}><td title={exactTime(b.createdAt)}>{new Date(b.createdAt).toLocaleString()}</td><td>{formatBytes(b.bytes)}</td>
        <td><code title={b.sha256}>{b.sha256.slice(0, 12)}…</code></td><td><StateChip tone={b.verified ? 'ok' : 'danger'}>{b.verified ? 'Intact' : 'Damaged'}</StateChip></td></tr>)}</tbody></table>}
    {status && <div className="project-edit-hint ws-settings-hint" role="note" data-pg-restore>
      <p><strong>A backup does not hold the secret key.</strong> Keep these files somewhere else as well; a restore cannot read secrets or check the audit log without them:</p>
      <ul>{status.keys.saveSeparately.map(k => <li key={k.name}><code>{k.name}</code> {k.present ? '' : '(not found on this server) '}— {k.why}</li>)}</ul>
      <p><strong>Restoring is a command, not a button.</strong> It replaces a whole database, so it is done at the server on purpose. {status.restore.stopFirst} Then put the files above back and run:</p>
      <p><code>{status.restore.command}</code></p></div>}
    {error && <p role="alert" className="settings-error">{error}</p>}
  </section>;
}

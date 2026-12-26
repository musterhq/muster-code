import React, { useCallback, useEffect, useState } from 'react';
import { DatabaseBackup, KeyRound, RotateCcw } from 'lucide-react';
import type { ServerBridge } from '../../webHost.ts';
import { agoLabel, exactTime } from '../../relativeTime';
import { StateChip } from '../HubParts';
import { formatBytes } from './sections';
import { useServerAction } from './serverAction';

/**
 * Settings › Server › PostgreSQL backups (administrators only, 13-1276): the server's own account and task database, which the scheduled
 * backups above do not cover. "Back up now" runs the same checksummed dump as the server command; the list shows each one with its size and
 * checksum. "Restore" never changes the running server: it checks the chosen backup, marks it so it is not deleted, and shows the command to run
 * at the stopped server (13-1283). The panel also says, always, that the secret key and chain anchors are not in a backup.
 * Everything shown is what `server.backup.pg.status` answers: names, sizes and checksums, never file contents, keys or the database address.
 */
export interface PgBackupEntry { name: string; createdAt: string; bytes: number; sha256: string; tables: number; auditEntries: number; verified: boolean; keyMatches?: boolean | null }
export interface PgPendingRestore { name: string; requestedAt: string; requestedBy: string; sha256: string }
export interface PgBackupStatus {
  directory: string; running: boolean; lastRunAt: string | null; lastError: string | null; backups: PgBackupEntry[];
  keep?: number; pendingRestore?: PgPendingRestore | null;
  schedule?: PgBackupSchedule;
  keys: { included: false; warning?: string; saveSeparately: { name: string; why: string; present: boolean }[] };
  restore: { command: string; stopFirst: string; restoreWith: string[] };
}
/** Automatic backups (13-1284): off until an administrator turns them on. `atHour` is kept as the server has it; this panel does not change it. */
export interface PgBackupSchedule { enabled: boolean; intervalHours: number; atHour: number | null; source: 'off' | 'setting' | 'environment'; nextRunAt: string | null; lastScheduledAt: string | null }
const errorText = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
const valid = (v: unknown): v is PgBackupStatus => !!v && typeof v === 'object' && Array.isArray((v as PgBackupStatus).backups) && Array.isArray((v as PgBackupStatus).keys?.saveSeparately) && typeof (v as PgBackupStatus).restore?.command === 'string';

export function PgBackupsPanel({ server }: { server: ServerBridge }): React.ReactElement | null {
  const [status, setStatus] = useState<PgBackupStatus | null>(null), [error, setError] = useState(''), [done, setDone] = useState(''), [offered, setOffered] = useState(true);
  const [asking, setAsking] = useState<string | null>(null), [keep, setKeep] = useState<string | null>(null);
  const [auto, setAuto] = useState<boolean | null>(null), [hours, setHours] = useState<string | null>(null);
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
  const prepare = (name: string) => void guarded(async () => {
    setDone(''); setAsking(null);
    try {
      const r = await server.invoke<{ pending: PgPendingRestore; status?: PgBackupStatus }>('server.backup.pg.restore.prepare', { name });
      setDone('Checked and marked for restore. The running server was not changed.'); setError('');
      if (valid(r.status)) setStatus(r.status); else await load();
    } catch (cause) { setError(errorText(cause)); await load(true); }
  });
  const clearPending = () => void guarded(async () => {
    setDone('');
    try { const r = await server.invoke<{ status?: PgBackupStatus }>('server.backup.pg.restore.cancel'); setError(''); if (valid(r.status)) setStatus(r.status); else await load(); } catch (cause) { setError(errorText(cause)); }
  });
  const saveKeep = () => void guarded(async () => {
    setDone('');
    try {
      const r = await server.invoke<{ keep: number; pruned: unknown[]; status?: PgBackupStatus }>('server.backup.pg.settings', { keep: Number(keep) });
      setDone(r.pruned.length ? `Keeping the newest ${r.keep}. Removed ${r.pruned.length} older ${r.pruned.length === 1 ? 'backup' : 'backups'}.` : `Keeping the newest ${r.keep}.`); setError(''); setKeep(null);
      if (valid(r.status)) setStatus(r.status); else await load();
    } catch (cause) { setError(errorText(cause)); }
  });
  const saveSchedule = () => void guarded(async () => {
    setDone('');
    const sch = status?.schedule; if (!sch) return;
    const enabled = auto ?? sch.enabled, intervalHours = Number(hours ?? sch.intervalHours);
    try {
      const r = await server.invoke<{ schedule: PgBackupSchedule; status?: PgBackupStatus }>('server.backup.pg.settings', { schedule: { enabled, intervalHours, atHour: intervalHours >= 24 ? sch.atHour : null } });
      setDone(r.schedule.enabled ? `Automatic backups are on, every ${r.schedule.intervalHours} ${r.schedule.intervalHours === 1 ? 'hour' : 'hours'}.` : 'Automatic backups are off.'); setError(''); setAuto(null); setHours(null);
      if (valid(r.status)) setStatus(r.status); else await load();
    } catch (cause) { setError(errorText(cause)); }
  });
  if (!offered) return null;
  const pending = status?.pendingRestore ?? null, keepNow = keep ?? String(status?.keep ?? '');
  return <section aria-label="PostgreSQL backups" id="server-pg-backups" tabIndex={-1}>
    <h3 className="preference-group-title">PostgreSQL backups</h3>
    <div className="preference-group"><div className="preference-row"><span className="preference-copy"><strong>Back up the server database</strong>
      <span>{status?.lastRunAt ? `Last backup ${agoLabel(status.lastRunAt)}.` : status ? 'No backup yet.' : 'Checking…'} A checked copy of the accounts, tasks, files and audit log. People can keep working while it runs.</span></span>
      <span className="preference-control"><button type="button" className="settings-button secondary" disabled={busy || !status || status.running} onClick={run}><DatabaseBackup size={13} aria-hidden="true"/> Back up now</button></span></div></div>
    {done && <p className="project-edit-hint ws-settings-hint" role="status">{done}</p>}
    {status?.lastError && <p className="project-edit-hint ws-settings-hint" role="status" data-tone="warn">The last attempt failed: {status.lastError}</p>}
    {status && status.keep !== undefined && <div className="preference-group"><div className="preference-row"><span className="preference-copy"><strong>Backups to keep</strong>
      <span>After each backup the older ones beyond this number are removed. The newest intact backup and the one marked for restore are never removed.</span></span>
      <span className="preference-control server-inline"><input type="number" min={1} max={365} step={1} aria-label="Backups to keep" className="settings-input" style={{ width: 72 }} value={keepNow} disabled={busy} onChange={e => setKeep(e.target.value)}/>
        <button type="button" className="settings-button secondary" disabled={busy || keep === null || keep === String(status.keep)} onClick={saveKeep}>Save</button></span></div></div>}
    {status?.schedule && (() => { const sch = status.schedule, on = auto ?? sch.enabled, h = hours ?? String(sch.intervalHours), changed = on !== sch.enabled || h !== String(sch.intervalHours);
      return <div className="preference-group" data-pg-schedule><div className="preference-row"><span className="preference-copy"><strong>Automatic backups</strong>
        <span>{sch.enabled ? `On: a backup is taken every ${sch.intervalHours} ${sch.intervalHours === 1 ? 'hour' : 'hours'}${sch.nextRunAt ? `; the next is ${Date.parse(sch.nextRunAt) <= Date.now() ? 'due now' : new Date(sch.nextRunAt).toLocaleString()}` : ''}.` : 'Off. The database is only backed up when you press Back up now.'}
          {sch.source === 'environment' ? ' Turned on in the server’s settings; saving here replaces that.' : ''}</span></span>
        <span className="preference-control server-inline"><label className="server-inline"><input type="checkbox" role="switch" aria-label="Automatic backups" checked={on} disabled={busy} onChange={e => setAuto(e.target.checked)}/> {on ? 'On' : 'Off'}</label>
          <input type="number" min={1} max={168} step={1} aria-label="Hours between backups" className="settings-input" style={{ width: 72 }} value={h} disabled={busy} onChange={e => setHours(e.target.value)}/>
          <button type="button" className="settings-button secondary" disabled={busy || !changed} onClick={saveSchedule}>Save schedule</button></span></div></div>; })()}
    {status && status.backups.length > 0 && <table className="server-table server-table-wide"><thead><tr><th>Backup</th><th>Size</th><th>Checksum</th><th>Check</th><th/></tr></thead>
      <tbody>{status.backups.map(b => { const other = b.keyMatches === false, marked = pending?.name === b.name; return <tr key={b.name} data-backup={b.name}><td title={exactTime(b.createdAt)}>{new Date(b.createdAt).toLocaleString()}</td><td>{formatBytes(b.bytes)}</td>
        <td><code title={b.sha256}>{b.sha256.slice(0, 12)}…</code></td><td><StateChip tone={b.verified && !other ? 'ok' : 'danger'}>{!b.verified ? 'Damaged' : other ? 'Other key' : 'Intact'}</StateChip></td>
        <td className="server-inline">{marked ? <StateChip tone="accent">Marked for restore</StateChip> : asking === b.name ? null
          : <button type="button" className="settings-button secondary" disabled={busy || !b.verified || other} title={!b.verified ? 'This backup is damaged and cannot be restored.' : other ? 'Made under a different server secret key than this server holds.' : undefined}
              aria-label={`Restore the backup from ${new Date(b.createdAt).toLocaleString()}`} onClick={() => setAsking(b.name)}><RotateCcw size={12} aria-hidden="true"/> Restore</button>}</td></tr>; })}</tbody></table>}
    {asking && <div className="server-link" role="alertdialog" aria-label="Restore this backup" data-pg-restore-confirm>
      <p><strong>Restore the backup from {new Date(status?.backups.find(b => b.name === asking)?.createdAt ?? Date.now()).toLocaleString()}?</strong> This does not change the running server or its data. It checks the backup, keeps it from being removed, and shows the command to run at the server, which replaces a database only after you stop the server and point it at an empty one.</p>
      <span className="server-inline"><button type="button" className="settings-button" disabled={busy} onClick={() => prepare(asking)}>Check and mark for restore</button>
        <button type="button" className="settings-button secondary" onClick={() => setAsking(null)}>Cancel</button></span></div>}
    {pending && status && <div className="project-edit-hint ws-settings-hint" role="note" data-pg-pending>
      <p><strong>Marked for restore:</strong> {new Date(status.backups.find(b => b.name === pending.name)?.createdAt ?? pending.requestedAt).toLocaleString()}. {status.restore.stopFirst} Put the key files below back, then run:</p>
      <p><code>{status.restore.command.replace('<backup name>', pending.name)}</code></p>
      <p><button type="button" className="settings-button secondary" disabled={busy} onClick={clearPending}>Clear the mark</button></p></div>}
    {status && <div className="project-edit-hint ws-settings-hint" role="note" data-pg-keys data-tone="warn">
      <p><KeyRound size={13} aria-hidden="true"/> <strong>Key material is not included in a backup.</strong> {status.keys.warning ?? 'Keep these files somewhere else as well; a restore cannot read secrets or check the audit log without them:'}</p>
      <ul>{status.keys.saveSeparately.map(k => <li key={k.name}><code>{k.name}</code> {k.present ? '' : '(not found on this server) '}— {k.why}</li>)}</ul></div>}
    {status && <div className="project-edit-hint ws-settings-hint" role="note" data-pg-restore>
      <p><strong>Restoring happens at the server, on purpose.</strong> It replaces a whole database, so the Restore button only checks a backup and marks it. {status.restore.stopFirst} Then put the key files above back and run:</p>
      <p><code>{status.restore.command}</code></p></div>}
    {error && <p role="alert" className="settings-error">{error}</p>}
  </section>;
}

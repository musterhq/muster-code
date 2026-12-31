import React, {useEffect, useRef, useState} from 'react';
import type {WorktreeSetup} from '../../shared/domains/git-protocol';
import {invoke} from '../bridge';
import {notifySuccess} from '../store';

/** #1227: the repository's opt-in worktree setup. Shown in the new-worktree picker; off until the user turns it on. */
export function WorktreeSetupForm({folderId, onDone}: {folderId: string; onDone?: () => void}): React.ReactElement {
  const [setup, setSetup] = useState<WorktreeSetup>();
  const [enabled, setEnabled] = useState(false);
  const [copy, setCopy] = useState('');
  const [port, setPort] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    invoke('git.worktree.setup', {folderId}).then(value => {
      if (!alive.current || !value) return;
      setSetup(value); setEnabled(value.enabled); setCopy(value.copy.join(', ')); setPort(String(value.basePort));
    }, cause => { if (alive.current) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { alive.current = false; };
  }, [folderId]);
  const save = async () => {
    setBusy(true); setError('');
    try {
      const next = await invoke('git.worktree.setupSave', {folderId, enabled, copy: copy.split(',').map(entry => entry.trim()).filter(Boolean), basePort: Number(port)});
      if (!alive.current) return;
      setSetup(next);
      notifySuccess(next.enabled ? 'New worktrees will be prepared' : 'New worktrees will be plain git checkouts');
      onDone?.();
    } catch (cause) { if (alive.current) setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { if (alive.current) setBusy(false); }
  };
  const base = Number(port) || setup?.basePort || 3000;
  return <div className="worktree-setup" aria-label="Worktree setup">
    <label className="worktree-setup-switch"><input type="checkbox" aria-label="Prepare new worktrees" checked={enabled} disabled={!setup || busy} onChange={event => setEnabled(event.target.checked)}/>Prepare new worktrees</label>
    <label className="worktree-setup-field"><span>Copy these ignored files</span>
      <input type="text" aria-label="Copy these ignored files" value={copy} disabled={!setup || busy} spellCheck={false} autoComplete="off" maxLength={2000} placeholder=".env*" onChange={event => setCopy(event.target.value)}/></label>
    <label className="worktree-setup-field"><span>Base port</span>
      <input type="text" inputMode="numeric" aria-label="Base port" value={port} disabled={!setup || busy} maxLength={5} onChange={event => setPort(event.target.value.replace(/\D/g, ''))}/></label>
    <p className="branch-picker-note">Each new worktree gets the listed files from the main checkout and its own <code>PORT</code> ({base + 10}, {base + 20}, …) with <code>MUSTER_PORT_OFFSET</code> in its terminals and commands. The main checkout is unchanged.</p>
    {error && <p className="branch-picker-error" role="alert">{error}</p>}
    <div className="branch-picker-buttons">
      {onDone && <button type="button" onClick={onDone} disabled={busy}>Cancel</button>}
      <button type="button" className="is-primary" disabled={!setup || busy} onClick={() => void save()}>Save</button>
    </div>
  </div>;
}

/** #1227: one line in the new-worktree picker that says what a new worktree gets, with the way to change it. */
export function WorktreeSetupLine({folderId, onOpen}: {folderId: string; onOpen: () => void}): React.ReactElement | null {
  const [setup, setSetup] = useState<WorktreeSetup>();
  useEffect(() => {
    let alive = true;
    invoke('git.worktree.setup', {folderId}).then(value => { if (alive && value) setSetup(value); }, () => {});
    return () => { alive = false; };
  }, [folderId]);
  if (!setup) return null;
  const summary = setup.enabled ? `Copies ${setup.copy.join(', ') || 'no files'} · own PORT from ${setup.basePort + 10}` : 'Plain git checkout, no files copied';
  return <div className="worktree-setup-line">
    <span title={summary}>{summary}</span>
    <button type="button" onClick={onOpen}>{setup.enabled ? 'Edit setup' : 'Set up…'}</button>
  </div>;
}

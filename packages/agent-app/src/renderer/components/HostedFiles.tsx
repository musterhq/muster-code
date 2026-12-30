/** The files a hosted worker attached to a ticket: open here, save to Downloads, or remove. One list for the Outputs panel and the ticket's own page. */
import {FileTypeIcon} from './FileTypeIcon';
import { Download, Trash2 } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import type { HostedFileRef, ServerOutputFile } from '../../shared/domains/paperclip-protocol';
import { fileSizeLabel, shortSha } from '../outputsModel';
import { invoke } from '../bridge';
import { notifySuccess } from '../store';
import { cleanIpcError } from './resourceErrors';
import { ServerOutputViewer } from './ServerOutputViewer';
// @ts-ignore -- side-effect CSS import; esbuild bundles it into dist/renderer/main.css
import './work.css';

/** Removing a worker's file is for the people who may edit the project; the server decides again when asked. Whoever may not never sees the action. */
export function useCanRemoveFiles(projectId: string | null, wanted: boolean): boolean {
  const [can, setCan] = useState(false);
  useEffect(() => {
    setCan(false);
    if (!wanted || !projectId) return;
    let live = true;
    void invoke('project.members.list', { projectId }).then(r => { if (live) setCan(r?.viewerGrant?.canDecide === true); }, () => undefined);
    return () => { live = false; };
  }, [projectId, wanted]);
  return can;
}

export function HostedFiles({ files, title, projectId, canRemove, onRemoved }: { files: readonly HostedFileRef[]; title: string; projectId: string; canRemove: boolean; onRemoved: () => void }): React.ReactElement | null {
  const [loading, setLoading] = useState<string | null>(null), [removing, setRemoving] = useState<string | null>(null), [confirm, setConfirm] = useState<string | null>(null);
  const [failed, setFailed] = useState<Record<string, string>>({}), [removedNow, setRemovedNow] = useState<ReadonlySet<string>>(new Set());
  const [viewing, setViewing] = useState<{ ref: HostedFileRef; file: ServerOutputFile } | null>(null);
  const clear = (id: string) => setFailed(m => { const { [id]: _gone, ...rest } = m; return rest; });
  const fail = (id: string, cause: unknown) => setFailed(m => ({ ...m, [id]: cleanIpcError(cause) }));
  // Downloaded with this sign-in, checked against its SHA-256, then shown here or saved into Downloads.
  const open = async (f: HostedFileRef) => {
    if (loading) return;
    setLoading(f.id); clear(f.id);
    try { setViewing({ ref: f, file: await invoke('paperclip.file.fetch', { id: f.id, sha256: f.sha256 }) }); }
    catch (cause) { fail(f.id, cause); } finally { setLoading(null); }
  };
  const save = (f: HostedFileRef) => void invoke('paperclip.file.save', { id: f.id, sha256: f.sha256 }).then(r => { if (r.saved) notifySuccess(`Saved “${r.fileName}” to Downloads.`); }, cause => fail(f.id, cause));
  const remove = async (f: HostedFileRef) => {
    if (removing) return;
    setRemoving(f.id); clear(f.id);
    try { await invoke('paperclip.file.remove', { id: f.id }); setRemovedNow(s => new Set(s).add(f.id)); setConfirm(null); notifySuccess(`Removed “${f.name}”. The record stays as Removed.`); onRemoved(); }
    catch (cause) { fail(f.id, cause); } finally { setRemoving(null); }
  };
  if (!files.length) return null;
  return <>
    <ul className="work-files" aria-label={`Files from ${title}`}>{files.map(file => { const f = removedNow.has(file.id) ? { ...file, state: 'removed' as const } : file; return <li key={f.id} className="work-file" data-state={f.state}>
      <FileTypeIcon path={f.name} size={15}/>
      <span className="work-file-name" title={f.name}>{f.name}</span>
      <span className="work-file-meta">{fileSizeLabel(f.size)} · <span title={f.sha256}>sha {shortSha(f.sha256)}</span></span>
      {f.state === 'stored' && <>
        <button type="button" className="settings-button secondary" aria-label={`Open ${f.name}`} disabled={loading === f.id} onClick={() => void open(f)}>Open</button>
        <button type="button" className="settings-button secondary" aria-label={`Save ${f.name} to Downloads`} onClick={() => save(f)}><Download size={13}/>Save</button>
        {canRemove && confirm !== f.id && <button type="button" className="settings-button secondary" aria-label={`Remove ${f.name}`} disabled={removing === f.id} onClick={() => setConfirm(f.id)}><Trash2 size={13}/>Remove</button>}
        {canRemove && confirm === f.id && <span className="work-file-confirm" role="group" aria-label={`Remove ${f.name}?`}>
          <span className="work-file-meta">Remove this file? Its contents are deleted from the server. The record stays, shown as Removed.</span>
          <button type="button" className="settings-button danger" aria-label={`Confirm removing ${f.name}`} disabled={removing === f.id} onClick={() => void remove(f)}>Remove</button>
          <button type="button" className="settings-button secondary" aria-label={`Keep ${f.name}`} disabled={removing === f.id} onClick={() => setConfirm(null)}>Keep</button></span>}</>}
      {f.state === 'too-large' && <span className="ws-chip" data-tone="warn" title="The worker's file was over 10 MB, so the server did not keep it.">Too large, not kept</span>}
      {f.state === 'removed' && <span className="ws-chip" data-tone="faint" title="A person removed this file from the server.">Removed</span>}
      {failed[f.id] && <span className="work-output-error" role="alert">{failed[f.id]}</span>}
    </li>; })}</ul>
    {viewing && <ServerOutputViewer title={viewing.ref.name} file={viewing.file} serverUrl={null} projectId={projectId} outputId={viewing.ref.id} hosted={{ id: viewing.ref.id, sha256: viewing.ref.sha256 }} onClose={() => setViewing(null)}/>}
  </>;
}

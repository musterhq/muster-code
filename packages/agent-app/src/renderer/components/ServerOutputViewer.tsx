/**
 * A server output that Muster downloaded into its private cache, in Muster's own viewer: text, pictures, PDFs and spreadsheets inline with the
 * readers the workspace's own files use, anything else with Open with / Reveal. Read-only. Download… and Open on server are here as well as on the row.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import {FileFeedback} from './FileFeedback';
import {FileTypeIcon} from './FileTypeIcon';
import { Download, ExternalLink, FolderOpen, X } from 'lucide-react';
import type { OpenWithApp } from '../../shared/domains/files-protocol';
import type { WorkbookPreview } from '../../shared/protocol';
import type { ServerOutputFile, ServerOutputPreview } from '../../shared/domains/paperclip-protocol';
import { invoke } from '../bridge';
import { cleanIpcError } from './resourceErrors';
import { delimitedCellType, parseDelimited } from './filePresentation';
import { isPatchName, PatchView } from './PatchView';
import { PdfFile } from './PdfFile';
import { WorkbookFile } from './WorkbookFile';
import { isWebHost } from '../webHost.ts';
import { device } from '../../shared/device-noun.ts';
import './file-actions.css';
import './artifact-viewer.css';

type Load = { state: 'loading' } | { state: 'ready'; preview: ServerOutputPreview } | { state: 'error'; message: string };
const kb = (bytes: number) => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

const nowhere = () => undefined;
/** A .csv or .tsv as the grid the workspace shows, or null when it does not read as a table. */
function table(name: string, text: string | undefined, cut: boolean): WorkbookPreview | null {
  const kind = /\.([ct]sv)$/i.exec(name)?.[1]?.toLowerCase();
  if (!kind || !text) return null;
  try {
    const { rows, limited } = parseDelimited(text, kind === 'csv' ? ',' : '\t');
    return rows.length ? { revision: name, sheets: [{ name, rows, types: rows.map(row => row.map(delimitedCellType)), formulas: {}, limited: limited || cut }], limited: limited || cut } : null;
  } catch { return null; }
}

export function ServerOutputContents({ file }: { file: ServerOutputFile }): React.ReactElement {
  const [load, setLoad] = useState<Load>({ state: 'loading' });
  const [apps, setApps] = useState<OpenWithApp[]>([]);
  useEffect(() => {
    let live = true; setLoad({ state: 'loading' });
    void invoke('paperclip.output.preview', { path: file.path }).then(preview => { if (live) setLoad({ state: 'ready', preview }); }, error => { if (live) setLoad({ state: 'error', message: cleanIpcError(error) }); });
    return () => { live = false; };
  }, [file.path]);
  const binary = load.state === 'ready' && load.preview.kind === 'binary';
  useEffect(() => { if (binary && !isWebHost()) void invoke('files.openWith.apps', { path: file.path }).then(list => setApps(list.apps.filter(app => app.id !== 'finder').slice(0, 4)), () => setApps([])); }, [binary, file.path]);
  const why = (load.state === 'ready' && load.preview.reason) || 'Muster cannot preview this type of file here.';
  const act = (work: () => Promise<unknown>) => () => void work().catch(error => setLoad({ state: 'error', message: cleanIpcError(error) }));
  const text = load.state === 'ready' && load.preview.kind === 'text' ? load.preview.text ?? '' : undefined, truncated = load.state === 'ready' && !!load.preview.truncated;
  const grid = useMemo(() => table(file.name, text, truncated), [file.name, text, truncated]);
  const plain = <pre className="artifact-viewer-body" tabIndex={0} aria-label="File contents">{text}</pre>;
  return <>
    <p className="artifact-viewer-note">Read-only copy from the server · {kb(file.size)}{truncated ? ' · showing the first 2 MB' : ''}</p>
    {load.state === 'loading' && <div role="status" className="artifact-viewer-status">Loading…</div>}
    {load.state === 'error' && <div role="alert" className="artifact-viewer-status">{load.message}</div>}
    {text !== undefined && (isPatchName(file.name) ? <PatchView text={text} cut={truncated} plain={plain}/> : grid ? <WorkbookFile workbook={grid} onLocation={nowhere} delimited/> : plain)}
    {load.state === 'ready' && load.preview.kind === 'document' && load.preview.document && <PdfFile document={load.preview.document} onLocation={nowhere}/>}
    {load.state === 'ready' && load.preview.kind === 'workbook' && load.preview.workbook && <WorkbookFile workbook={load.preview.workbook} onLocation={nowhere}/>}
    {load.state === 'ready' && load.preview.kind === 'image' && <img className="server-output-image" src={load.preview.dataUrl} alt={file.name}/>}
    {binary && isWebHost() && <div className="artifact-viewer-status">{why} Download it to open it on your device.</div>}
    {binary && !isWebHost() && <div className="artifact-viewer-status">{why}
      <div className="work-inline-form">
        <button type="button" className="settings-button secondary" onClick={act(() => invoke('files.external.reveal', { path: file.path }))}><FolderOpen size={13}/>Reveal in {device().fileManager}</button>
        {apps.map(app => <button key={app.id} type="button" className="settings-button secondary" onClick={act(() => invoke('files.external.openWith', { path: file.path, app: app.id }))}>Open with {app.name}</button>)}
      </div></div>}
  </>;
}

export function ServerOutputViewer({ title, file, serverUrl, projectId, outputId, hosted, onClose }: { title: string; file: ServerOutputFile; serverUrl: string | null; projectId: string; outputId: string; /** A file a hosted worker attached: Download… saves it into Downloads (checked against its SHA-256) and shows it there. */ hosted?: { id: string; sha256: string }; onClose: () => void }): React.ReactElement {
  const [note, setNote] = useState('');
  return <Dialog.Root open onOpenChange={next => { if (!next) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Backdrop className="file-dialog-backdrop"/>
      <Dialog.Popup className="file-dialog artifact-viewer" aria-label={`${title} (read-only copy from the server)`}>
        <div className="file-dialog-heading">
          <Dialog.Title className="artifact-viewer-title"><FileTypeIcon path={title} size={16}/><span title={title}>{title}</span></Dialog.Title>
          <span className="server-output-actions"><FileFeedback key={outputId} name={title} identity={file} remote={{kind:'personal',workspace:'',reference:JSON.stringify(['server',projectId,outputId,hosted?.sha256,file.path])}}/>
          <button type="button" className="icon-button" aria-label={`Download ${title}`} title="Download…" onClick={() => void (hosted ? invoke('paperclip.file.save', { id: hosted.id, sha256: hosted.sha256 }) : invoke('paperclip.output.save', { id: outputId, projectId })).then(r => setNote(r.saved ? `Saved ${r.fileName}.` : ''), e => setNote(cleanIpcError(e)))}><Download size={14}/></button>
          {serverUrl && <button type="button" className="icon-button" aria-label={`Open ${title} on server`} title="Open on server" onClick={() => void invoke('link.open', { url: serverUrl }).catch(() => undefined)}><ExternalLink size={14}/></button>}
          <Dialog.Close className="artifact-viewer-close" aria-label="Close"><X size={14}/></Dialog.Close>
          </span>
        </div>
        {note && <div role="status" className="artifact-viewer-status">{note}</div>}
        <ServerOutputContents file={file}/>
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>;
}

import React, {useState} from 'react';
import {ContextMenu} from '@base-ui/react/context-menu';
import {AppWindow, ChevronRight, ClipboardCopy, Columns2, Copy, Download, FileText, FolderOpen, FolderTree, MessageSquarePlus, SquareArrowOutUpRight} from 'lucide-react';
import {invoke} from '../bridge';
import {copyText} from '../clipboard';
import {activeChat, getState, makeTabPermanent, notifyError, notifySuccess, openFile, openFilesTab, setComposerDraft} from '../store';
import {insertWorkspaceReference} from './composerMenus';
import {device} from '../../shared/device-noun.ts';
import type {OpenWithApp} from '../../shared/domains/files-protocol';
import {FileTypeIcon} from './FileTypeIcon';
import './file-context-menu.css';
import {defaultOpenApp} from './fileOpenApps.ts';
export {defaultOpenApp};

/** The editor the user last chose in "Open in" (OpenInMenu remembers it per kind), for the menu label. */
const editorId = (): string => { try { return localStorage.getItem('muster.openWith.code') || 'vscode'; } catch { return 'vscode'; } };
const EDITOR_NAMES: Record<string, string> = {vscode: 'VS Code', cursor: 'Cursor', zed: 'Zed', windsurf: 'Windsurf', sublime: 'Sublime Text', xcode: 'Xcode'};
const preferredEditor = (): string => EDITOR_NAMES[editorId()] ?? 'external editor';
const mod = () => (device().platform === 'darwin' ? '⌘' : 'Ctrl+');

export const fileActions = {
  /** Single click: a preview tab (italic, replaced by the next preview). */
  preview: (folderId: string, path: string, line?: number) => void openFile(folderId, path, line, {preview: true}),
  /** Double click / Enter / "Open": a pinned tab. */
  open: (folderId: string, path: string, line?: number) => { void openFile(folderId, path, line).then(() => makeTabPermanent(`file:${folderId}:${path}`)); },
  addToChat: (path: string) => { const chat = activeChat(); if (!chat) return; const text = getState().composerDrafts[chat.id]?.text ?? chat.draft; setComposerDraft(chat.id, insertWorkspaceReference(text, path).text); },
};

/** Round 2: the side pane is showing (it opens, and so narrows the chat, on a file's first click). */
const sidePaneOpen = () => (document.querySelector('aside.workspace')?.getBoundingClientRect().width ?? 0) > 0;
/** Longer than the gap between a double click's two clicks on the platforms we ship on. */
export const DOUBLE_CLICK_MS = 260;
let pendingPreview: ReturnType<typeof setTimeout> | undefined;
/** Round 2: a file name in a reply or a diff card. A click previews, a double click opens a pinned tab.
 *  - The second press of a double click never selects the word (so the Quote bubble stays away).
 *  - With the side pane closed, the first click waits out the double-click gap before it opens the pane: opening it
 *    narrows the chat and reflows the reply, and the second click would otherwise land on a different word. */
export function fileLinkHandlers(folderId: string, path: string, line?: number, before?: () => void) {
  return {
    onMouseDown: (event: React.MouseEvent) => { if (event.detail > 1) event.preventDefault(); },
    onClick: (event: React.MouseEvent) => {
      event.stopPropagation(); before?.();
      if (event.detail > 1) return;
      clearTimeout(pendingPreview);
      if (sidePaneOpen()) { fileActions.preview(folderId, path, line); return; }
      pendingPreview = setTimeout(() => { pendingPreview = undefined; fileActions.preview(folderId, path, line); }, DOUBLE_CLICK_MS);
    },
    onDoubleClick: (event: React.MouseEvent) => {
      event.preventDefault(); event.stopPropagation(); before?.();
      clearTimeout(pendingPreview); pendingPreview = undefined;
      window.getSelection()?.removeAllRanges();
      fileActions.open(folderId, path, line);
    },
  };
}

function AppIcon({app}: {app?: OpenWithApp}): React.ReactElement {
  return app?.icon ? <img className="file-context-app-icon" src={app.icon} alt="" aria-hidden="true" draggable={false}/> : <SquareArrowOutUpRight size={14}/>;
}

/**
 * Design 2027-01, round 2: one right-click menu for a file or folder wherever it appears (Files tree, file links in
 * replies, diff cards, the changed-files list). Same items, same order, same shortcuts everywhere. Folders drop the items
 * that only make sense for one file's bytes (Copy file contents, Save as…).
 */
export function FileContextMenu({folderId, path, kind = 'file', children}: {folderId: string; path: string; kind?: 'file' | 'directory'; children: React.ReactNode}): React.ReactElement {
  const [apps, setApps] = useState<OpenWithApp[] | null>(null);
  const folder = getState().snapshot?.folders.find(item => item.id === folderId);
  const root = folder?.path?.replace(/[\\/]+$/, '');
  const run = (task: () => unknown) => () => { Promise.resolve().then(task).catch(notifyError); };
  const m = mod();
  const directory = kind === 'directory';
  const onOpenChange = (open: boolean) => {
    if (!open || apps) return;
    const listed = directory ? invoke('files.openFolderWith.apps', undefined) : invoke('files.openWith.apps', {path});
    void listed.then(result => setApps(result.apps.filter(app => app.id !== 'finder')), () => setApps([]));
  };
  const main = directory ? undefined : defaultOpenApp(apps ?? [], editorId());
  const others = (apps ?? []).filter(app => app !== main);
  // A folder's root opens as a workspace; a file or sub-folder opens by its path inside the folder (the host confines it).
  const openWith = (app: OpenWithApp) => directory && !path ? invoke('files.openFolderWith', {folderId, app: app.id}) : invoke('files.openWith', {folderId, path, app: app.id});
  const copyContents = async () => { const file = await invoke('files.readFull', {folderId, path}); await copyText(file.text); notifySuccess(file.truncated ? `Copied the first part of ${path.split('/').pop()}` : `Copied ${path.split('/').pop()}`); };
  const saveAs = async () => { const result = await invoke('files.saveCopy', {folderId, path}); if (result.saved) notifySuccess(`Saved ${result.fileName ?? 'a copy'}`); };
  const name = path.split('/').pop() || path;
  return <ContextMenu.Root onOpenChange={onOpenChange}>
    <ContextMenu.Trigger render={<span className="file-context-trigger"/>}>{children}</ContextMenu.Trigger>
    <ContextMenu.Portal><ContextMenu.Positioner className="file-context-positioner"><ContextMenu.Popup className="ui-menu file-context-menu" data-kind={kind}>
      <div className="file-context-head"><FileTypeIcon path={path} directory={directory}/><span title={path}>{path}</span></div>
      {directory
        ? <ContextMenu.Item onClick={run(() => openFilesTab(folderId, folder?.name ?? name))}><FolderTree size={14}/>Show in Files<kbd>↵</kbd></ContextMenu.Item>
        : <>
          <ContextMenu.Item onClick={run(() => fileActions.open(folderId, path))}><FileText size={14}/>Open file<kbd>↵</kbd></ContextMenu.Item>
          <ContextMenu.Item onClick={run(() => fileActions.open(folderId, path))}><Columns2 size={14}/>Open to the side<kbd>{m}↵</kbd></ContextMenu.Item>
        </>}
      {main
        ? <ContextMenu.Item onClick={run(() => openWith(main))} data-testid="file-menu-default-app"><AppIcon app={main}/>Open in {main.name}<kbd>{m}⇧O</kbd></ContextMenu.Item>
        : <ContextMenu.Item onClick={run(() => invoke('files.openWith', {folderId, path, app: editorId()}))}><SquareArrowOutUpRight size={14}/>Open in {preferredEditor()}<kbd>{m}⇧O</kbd></ContextMenu.Item>}
      <ContextMenu.SubmenuRoot>
        <ContextMenu.SubmenuTrigger className="file-context-submenu-trigger" disabled={apps !== null && others.length === 0}><AppWindow size={14}/>Open with<ChevronRight size={13} className="file-context-chevron" aria-hidden="true"/></ContextMenu.SubmenuTrigger>
        <ContextMenu.Portal><ContextMenu.Positioner className="file-context-positioner" sideOffset={2} alignOffset={-4}><ContextMenu.Popup className="ui-menu file-context-menu file-context-apps">
          {apps === null && <div className="file-context-note">Looking for apps…</div>}
          {others.map(app => <ContextMenu.Item key={app.id} onClick={run(() => openWith(app))}><AppIcon app={app}/>{app.name}</ContextMenu.Item>)}
        </ContextMenu.Popup></ContextMenu.Positioner></ContextMenu.Portal>
      </ContextMenu.SubmenuRoot>
      <ContextMenu.Separator className="file-context-sep"/>
      {!directory && <ContextMenu.Item onClick={run(saveAs)}><Download size={14}/>Save as…<kbd>{m}⇧S</kbd></ContextMenu.Item>}
      <ContextMenu.Item onClick={run(() => copyText(root ? `${root}/${path}` : path))}><Copy size={14}/>Copy path<kbd>{m}⌥C</kbd></ContextMenu.Item>
      <ContextMenu.Item onClick={run(() => copyText(path))}><Copy size={14}/>Copy relative path<kbd>{m}⌥⇧C</kbd></ContextMenu.Item>
      {!directory && <ContextMenu.Item onClick={run(copyContents)}><ClipboardCopy size={14}/>Copy file contents</ContextMenu.Item>}
      <ContextMenu.Item onClick={run(() => invoke('files.reveal', {folderId, path}))}><FolderOpen size={14}/>Reveal in {device().fileManager}<kbd>{m}⌥R</kbd></ContextMenu.Item>
      <ContextMenu.Separator className="file-context-sep"/>
      <ContextMenu.Item onClick={run(() => fileActions.addToChat(path))}><MessageSquarePlus size={14}/>Add to chat<kbd>{m}L</kbd></ContextMenu.Item>
    </ContextMenu.Popup></ContextMenu.Positioner></ContextMenu.Portal>
  </ContextMenu.Root>;
}

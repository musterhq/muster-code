import React from 'react';
import {ContextMenu} from '@base-ui/react/context-menu';
import {AppWindow, Columns2, Copy, FileText, FolderOpen, MessageSquarePlus, SquareArrowOutUpRight} from 'lucide-react';
import {invoke} from '../bridge';
import {copyText} from '../clipboard';
import {activeChat, getState, makeTabPermanent, notifyError, openFile, setComposerDraft} from '../store';
import {insertWorkspaceReference} from './composerMenus';
import {device} from '../../shared/device-noun.ts';
import {FileTypeIcon} from './FileTypeIcon';
import './file-context-menu.css';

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

/**
 * Design 2027-01: one right-click menu for a file wherever it appears (Files tree, file links in replies, diff cards,
 * the changed-files list). Same items, same order, same shortcuts everywhere.
 */
export function FileContextMenu({folderId, path, children}: {folderId: string; path: string; children: React.ReactNode}): React.ReactElement {
  const root = getState().snapshot?.folders.find(folder => folder.id === folderId)?.path?.replace(/[\\/]+$/, '');
  const run = (task: () => unknown) => () => { Promise.resolve().then(task).catch(notifyError); };
  const m = mod();
  return <ContextMenu.Root>
    <ContextMenu.Trigger render={<span className="file-context-trigger"/>}>{children}</ContextMenu.Trigger>
    <ContextMenu.Portal><ContextMenu.Positioner className="file-context-positioner"><ContextMenu.Popup className="ui-menu file-context-menu">
      <div className="file-context-head"><FileTypeIcon path={path}/><span title={path}>{path}</span></div>
      <ContextMenu.Item onClick={run(() => fileActions.open(folderId, path))}><FileText size={14}/>Open<kbd>↵</kbd></ContextMenu.Item>
      <ContextMenu.Item onClick={run(() => fileActions.open(folderId, path))}><Columns2 size={14}/>Open to the side<kbd>{m}↵</kbd></ContextMenu.Item>
      <ContextMenu.Item onClick={run(() => invoke('files.openWith', {folderId, path, app: editorId()}))}><SquareArrowOutUpRight size={14}/>Open in {preferredEditor()}<kbd>{m}⇧O</kbd></ContextMenu.Item>
      <ContextMenu.Item onClick={run(() => invoke('files.reveal', {folderId, path}))}><FolderOpen size={14}/>Reveal in {device().fileManager}<kbd>{m}⌥R</kbd></ContextMenu.Item>
      <ContextMenu.Separator className="file-context-sep"/>
      <ContextMenu.Item onClick={run(() => copyText(root ? `${root}/${path}` : path))}><Copy size={14}/>Copy path<kbd>{m}⌥C</kbd></ContextMenu.Item>
      <ContextMenu.Item onClick={run(() => copyText(path))}><Copy size={14}/>Copy relative path<kbd>{m}⌥⇧C</kbd></ContextMenu.Item>
      <ContextMenu.Separator className="file-context-sep"/>
      <ContextMenu.Item onClick={run(() => fileActions.addToChat(path))}><MessageSquarePlus size={14}/>Add to chat<kbd>{m}L</kbd></ContextMenu.Item>
      <ContextMenu.Item onClick={run(() => invoke('files.openWith.apps', {path}))}><AppWindow size={14}/>Open with…</ContextMenu.Item>
    </ContextMenu.Popup></ContextMenu.Positioner></ContextMenu.Portal>
  </ContextMenu.Root>;
}

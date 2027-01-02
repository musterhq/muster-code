import React from 'react';
import {Settings2, Database, AppWindow, Box, ChartColumn, Smartphone, Workflow, Inbox, MessagesSquare, NotebookPen, Bot, Braces, File, FileArchive, FileAudio, FileCode, FileImage, Image, FileLock, FileSpreadsheet, FileText, FileType, FileVideo, Files, Folder, FolderOpen, GitBranch, GitCompare, GitMerge, GitPullRequest, Globe, Link2, History, Monitor, PictureInPicture2, Presentation, SquareTerminal, type LucideIcon} from 'lucide-react';
import type {WorkspaceTab} from '../store';
import type {RichKind} from '../../shared/rich-fence';
import {fileFamily, fileIcon, type FileFamily, type FileIconKind} from './filePresentation';
import './file-type-icon.css';

const GLYPHS: Record<FileIconKind, LucideIcon> = {
  folder: Folder, markdown: FileText, json: Braces, typescript: FileCode, javascript: FileCode, css: FileType, html: Globe,
  image: FileImage, pdf: FileText, sheet: FileSpreadsheet, doc: FileText, slides: Presentation, archive: FileArchive,
  lock: FileLock, audio: FileAudio, video: FileVideo, model: Box, code: FileCode, text: FileText, file: File,
};

/** Round 2: the glyph says what a file is for; the muted hue (file-type-icon.css, by family) says which language. */
const FAMILY_GLYPHS: Partial<Record<FileFamily, LucideIcon>> = {shell: SquareTerminal, config: Settings2, data: Database, lock: FileLock, archive: FileArchive, json: Braces};

/** Per-type file glyph with a quiet tone, shared by the tree, search results and resource tabs. */
export function FileTypeIcon({path, directory = false, open = false, size = 13, className = ''}: {path: string; directory?: boolean; open?: boolean; size?: number; className?: string}): React.ReactElement {
  if (directory) {
    const Glyph = open ? FolderOpen : Folder;
    return <Glyph size={size} aria-hidden="true" className={`file-type-icon ${className}`} data-tone="folder"/>;
  }
  const {kind, tone} = fileIcon(path);
  const family = fileFamily(path);
  const Glyph = FAMILY_GLYPHS[family] ?? GLYPHS[kind];
  return <Glyph size={size} aria-hidden="true" className={`file-type-icon ${className}`} data-kind={kind} data-tone={tone} data-family={family}/>;
}

const KIND_GLYPHS: Record<Exclude<WorkspaceTab['kind'], 'file' | 'attachment'>, LucideIcon> = {
  diff: GitCompare, git: GitBranch, changes: GitCompare, files: Files, browser: Globe, processes: SquareTerminal, computer: Monitor, subagents: Bot, pullRequest: GitPullRequest, history: History, conflict: GitMerge,
  canvas: NotebookPen, sideChat: MessagesSquare, pluginUi: AppWindow, inbox: Inbox, liveView: PictureInPicture2, rich: Workflow, device: Smartphone, links: Link2,
};

const RICH_GLYPHS: Record<RichKind, LucideIcon> = {diagram: Workflow, chart: ChartColumn, report: FileCode, model: Box, device: Smartphone};

/** 13px glyph for a resource tab or a recently closed resource: kind glyph, or the file-type icon (also used for an
 * attachment tab, whose `path` carries its file name so it gets the same extension-based glyph as a workspace file). */
export function ResourceTabIcon({tab, className = 'workspace-tab-icon'}: {tab: Pick<WorkspaceTab, 'kind' | 'path' | 'title'> & Partial<Pick<WorkspaceTab, 'richKind'>>; className?: string}): React.ReactElement {
  if (tab.kind === 'file' || tab.kind === 'attachment') {
    const {kind} = fileIcon(tab.path ?? tab.title);
    const Glyph = kind === 'image' ? Image : kind === 'markdown' || kind === 'text' ? File : GLYPHS[kind];
    return <Glyph size={15} className={className} aria-hidden="true" data-kind={kind}/>;
  }
  const Glyph = tab.kind === 'rich' && tab.richKind ? RICH_GLYPHS[tab.richKind] : KIND_GLYPHS[tab.kind];
  return <Glyph size={14} aria-hidden="true" className={className}/>;
}

import { ArrowDownUp, ArrowLeft, CheckCircle2, ChevronRight, Eye, EyeOff, FileText, FolderClosed, LayoutGrid, List, MessagesSquare, Plus, Search, Zap } from 'lucide-react';
import { ProjectCover } from '../../project-studio/ProjectCover';
import { Menu } from '@base-ui/react/menu';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Project } from '../../shared/protocol';
import type { ProjectDetails } from '../../shared/domains/projects-protocol';
import type { WorkspaceProject, WorkspaceTask } from '../../shared/domains/paperclip-protocol';
import type { Chat } from '../../shared/protocol';
import { NAMES } from '../../shared/workspace-names';
import { invoke } from '../bridge';
import { restoreFocus } from '../focus';
import { openHub, refreshWorkspace, useWorkspace } from '../hubStore';
import { onNewProjectRequest, takeNewProjectRequest } from '../projectIntent';
import { clearPendingProject, onOpenProject, peekPendingProject, setCurrentProject } from '../projectFocus';
import { notifyError, openAutomationsScreen, selectChat } from '../store';
import { PROJECT_STATUS_LABEL, PROJECT_STATUSES, isOverdue, type ProjectStatus } from '../../shared/domains/work-protocol';
import { StarButton, dayLabel } from './WorkParts';
import { Tip } from './Tooltip';
import { useStoreSelector } from '../useStore';
import type { HubNav } from './HubPages';
import { NewProjectForm } from './NewProjectForm';
import { ProjectPage } from './ProjectPage';
import { ResourceState } from './ResourceState';
// @ts-ignore -- side-effect CSS import; esbuild bundles it into dist/renderer/main.css
import './projects-screen.css';
// @ts-ignore -- side-effect CSS import; esbuild bundles it into dist/renderer/main.css
import './hub.css';
// @ts-ignore -- side-effect CSS import; esbuild bundles it into dist/renderer/main.css
import './workspace.css';
import { serverName, serverShort } from '../serverName';
import { useGate } from '../serverRole';
import { markSeen } from '../welcome';
import { RoleReason, gatedProps } from './RoleReason';

const fromSnapshot = (p: Project): ProjectDetails => ({ ...p, primaryFolderId: p.folderIds[0] ?? null, archived: false, archivedAt: null });

/**
 * Projects (#193), like Paperclip's: a list of projects (yours, and the linked Paperclip's, tagged), and one project page
 * for every project (Tasks · Roster · Outputs · Settings · Budget). The parent owns routing (onBack) and chat handoff
 * (onStartChat). While it is on screen it keeps the workspace snapshot live (hubStore.useWorkspace).
 */
export function ProjectsScreen({ onBack, onStartChat }: { onBack: () => void; onStartChat: (projectId: string, folderId?: string) => void }) {
  const snapshot = useStoreSelector(state=>state.snapshot);
  const ws = useWorkspace();
  const [details, setDetails] = useState<ProjectDetails[] | null>(null);
  const [creating, setCreating] = useState(takeNewProjectRequest);
  // A project just made through the form opens its setup wizard once (C20).
  const [setupFor, setSetupFor] = useState<string | null>(null);
  useEffect(() => onNewProjectRequest(() => setCreating(true)), []);
  // Peek in the initializer and consume in an effect: a first render React throws away never loses the request.
  const [fileToOpen,setFileToOpen]=useState<string>();
  const [selectedId, setSelectedId] = useState<string | null>(() => peekPendingProject());
  const [openTab, setOpenTab] = useState<'dashboard' | 'discussion' | 'tasks'>('discussion');
  useEffect(() => { clearPendingProject(selectedId); }, []);
  const back = useRef<HTMLButtonElement>(null);
  const launcher = useRef<Element | null>(null);
  useEffect(() => { launcher.current = document.activeElement; back.current?.focus(); }, []);
  useEffect(() => onOpenProject(id => { setCreating(false); setOpenTab('discussion'); setSelectedId(id); }), []);
  const version = snapshot?.version;
  useEffect(() => {
    let cancelled = false;
    invoke('project.list', undefined).then(list => { if (!cancelled) setDetails(list); }).catch(() => { if (!cancelled) setDetails(null); });
    return () => { cancelled = true; };
  }, [version]);
  const leave = () => { onBack(); restoreFocus(launcher.current); };
  const folders = snapshot?.folders ?? [];
  const chats = snapshot?.chats ?? [];
  const known = new Set((snapshot?.projects ?? []).map(p => p.id));
  const listed = new Set(details?.map(p => p.id));
  // A project created since the last project.list shows from the snapshot until the list catches up.
  const projects = [...(details ?? []).filter(p => known.has(p.id)), ...(snapshot?.projects ?? []).filter(p => !listed.has(p.id)).map(fromSnapshot)];
  const selected = selectedId ? projects.find(p => p.id === selectedId) ?? null : null;
  const upsert = (next: ProjectDetails) => setDetails(list => list ? list.map(p => p.id === next.id ? next : p) : list);
  // An agent opened from a project's Roster keeps that project as its breadcrumb (not the hub's last page, the Inbox).
  const nav: HubNav = { onOpenTask: (id,requestId) => openHub('task',id,selected?{page:'project',arg:selected.id}:undefined,requestId), onOpenAgent: id => openHub('agent', id, selected ? { page: 'project', arg: selected.id } : undefined), onOpenChat: id => { void selectChat(id); onBack(); } };
  const toList = () => { setFileToOpen(undefined); setCreating(false); setSelectedId(null); setOpenTab('discussion'); };
  // A shortcut such as "new task" lands in the project that is open.
  useEffect(() => { setCurrentProject(selected?.id ?? null); if (selected) markSeen('project'); return () => setCurrentProject(null); }, [selected?.id]);

  return <section className="project-screen" aria-label={NAMES.projects} onKeyDown={e => {
    if (e.key !== 'Escape' || e.defaultPrevented || !e.currentTarget.contains(e.target as Node) || (e.target as HTMLElement).closest('input,textarea,select,[role="dialog"],[role="menu"]')) return;
    e.preventDefault(); if (selected || creating) toList(); else leave();
  }}>
    <header className="project-topbar"><button ref={back} className="settings-back" onClick={leave}><ArrowLeft size={15}/>Back to app</button>
      <span className="ws-crumb">{selected || creating ? <><button type="button" className="ws-crumb-link" onClick={toList}>{NAMES.projects}</button><ChevronRight size={13} aria-hidden="true"/><strong>{creating ? 'New project' : selected!.name}</strong></> : <strong>{NAMES.projects}</strong>}</span></header>
    <div className="project-main pp-host">
      {creating ? <div className="project-main-inner"><NewProjectForm folders={folders} onClose={toList} onCreated={(p, guided) => { setCreating(false); setSetupFor(guided ? p.id : null); setSelectedId(p.id); }}/></div>
        : selected ? <ProjectPage initialFile={fileToOpen} key={selected.id} snapshot={ws.snapshot} projectId={selected.id} nav={nav} initialTab={openTab} startSetup={setupFor === selected.id}
            muster={{ project: selected, allFolders: folders, chats: chats.filter(c => c.projectId === selected.id), onUpdated: upsert, onStartChat: folderId => onStartChat(selected.id, folderId), onOpenChat: nav.onOpenChat, onLeave: onBack, onDeleted: toList }}/>
        : selectedId && details ? <ResourceState kind="empty" message="This project no longer exists."><button type="button" className="settings-button secondary" onClick={toList}>All projects</button></ResourceState>
        : <ProjectList projects={projects} workspace={ws.snapshot?.projects ?? []} tasks={ws.snapshot?.tasks ?? []} chats={chats} onKanban={id=>{setFileToOpen(undefined);setOpenTab('tasks');setSelectedId(id)}} onOpenDiscussion={id => { setFileToOpen(undefined); setOpenTab('discussion'); setSelectedId(id); }} onOpen={(id,fileId)=>{setFileToOpen(fileId);setOpenTab('discussion');setSelectedId(id)}} onCreate={() => setCreating(true)}/>}
    </div>
  </section>;
}

type ProjectSort = 'name' | 'recent';
type HomeTab = 'Suggested' | 'All projects' | 'Tasks' | 'Discussions' | 'Files' | 'Automations';
const HOME_TABS: HomeTab[] = ['Suggested', 'All projects', 'Tasks', 'Discussions', 'Files', 'Automations'];
type PersonalFileRow = { id: string; title: string; kind: string; projectId: string; projectName: string; at: string | null };
const FILE_KIND: Record<string, string> = { doc: 'Document', sheet: 'Sheet', slides: 'Slides', note: 'Note' };
/** Personal files saved by ProjectFileButton for one project: only real saved files, newest version first. */
export function personalFiles(projects: { id: string; name: string }[]): PersonalFileRow[] {
  const out: PersonalFileRow[] = [];
  for (const p of projects) {
    let list: unknown = [];
    try { list = JSON.parse(localStorage.getItem(`muster.personalFiles.local.${p.id}`) || '[]'); } catch { list = []; }
    if (!Array.isArray(list)) continue;
    for (const f of list as { id?: unknown; title?: unknown; kind?: unknown; versions?: { at?: unknown }[] }[]) {
      if (!f || typeof f.id !== 'string') continue;
      const at = Array.isArray(f.versions) ? f.versions.map(v => typeof v?.at === 'string' ? v.at : '').filter(Boolean).sort().at(-1) ?? null : null;
      out.push({ id: f.id, title: typeof f.title === 'string' && f.title.trim() ? f.title : 'Untitled', kind: FILE_KIND[String(f.kind)] ?? 'File', projectId: p.id, projectName: p.name, at });
    }
  }
  return out.sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));
}
/** Paperclip's project list: an icon, name and goal, task count and state; Paperclip projects are tagged and open in the hub. */
function ProjectList({ projects, workspace, tasks, chats, onKanban, onOpenDiscussion, onOpen, onCreate: create }: { projects: ProjectDetails[]; workspace: WorkspaceProject[]; tasks: WorkspaceTask[]; chats: Chat[]; onKanban:(id:string)=>void; onOpenDiscussion: (projectId: string) => void; onOpen: (id: string,fileId?:string) => void; onCreate: () => void }): React.ReactElement {
  const [tab, setTab] = useState<HomeTab>('Suggested');
  const [grid, setGrid] = useState(true);
  const createGate = useGate('create-project');
  const onCreate = () => { if (createGate.allowed) create(); };
  const [sort, setSort] = useState<ProjectSort>('name');
  const [showArchived, setShowArchived] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<ProjectStatus | null>(null);
  const stats = useMemo(() => new Map(workspace.map(p => [p.id, p])), [workspace]);
  const all = [
    ...projects.filter(p => showArchived || !p.archived).map(p => { const w = stats.get(p.id); return { id: p.id, name: p.name, detail: p.goal, source: 'local' as const, archived: p.archived, paused: w?.paused ?? false, tasks: w?.taskCount ?? null, open: w?.openCount ?? null, org: w?.org ?? null, edited: w?.editedHere ?? false, status: (PROJECT_STATUSES.includes(w?.status as ProjectStatus) ? w!.status : 'in_progress') as ProjectStatus, targetDate: w?.targetDate ?? null, starred: Boolean(w?.starred), hidden: Boolean(w?.hidden) }; }),
    ...workspace.filter(p => p.source === 'paperclip').map(p => ({ id: p.id, name: p.name, detail: p.description, source: 'paperclip' as const, archived: false, paused: p.paused, tasks: p.taskCount, open: p.openCount, org: p.org ?? serverName(), edited: false, status: 'in_progress' as ProjectStatus, targetDate: null as string | null, starred: false, hidden: false })),
  ];
  // Starred projects first; hidden ones fold away behind a toggle (the sidebar is not touched).
  const hiddenCount = all.filter(r => r.hidden).length;
  const needle = query.trim().toLowerCase();
  const rows = all.filter(r => (showHidden || !r.hidden) && (!statusFilter || r.status === statusFilter) && (!needle || `${r.name} ${r.detail ?? ''}`.toLowerCase().includes(needle))).sort((a, b) => Number(b.starred) - Number(a.starred) || (sort === 'name' ? a.name.localeCompare(b.name) : (b.open ?? 0) - (a.open ?? 0) || a.name.localeCompare(b.name)));
  const archived = projects.filter(p => p.archived).length;
  type Row = typeof all[number];
  const mark = (id: string, patch: { starred?: boolean; hidden?: boolean }) => void invoke('work.star.set', { kind: 'project', id, ...patch }).then(() => refreshWorkspace(), notifyError);
  // Projects you made first; each Paperclip org (imported or linked) gets its own group, named for the org.
  const orgs = [...new Set(rows.map(r => r.org).filter((o): o is string => Boolean(o)))].sort((a, b) => a.localeCompare(b));
  const groups = [{ org: null as string | null, rows: rows.filter(r => !r.org) }, ...orgs.map(org => ({ org: org as string | null, rows: rows.filter(r => r.org === org) }))].filter(g => g.org !== null || g.rows.length > 0 || orgs.length === 0);
  const open = (r: { id: string; source: 'local' | 'paperclip' }) => r.source === 'paperclip' ? openHub('project', r.id) : onOpen(r.id);
  const personal = projects.filter(p => !p.archived && !stats.get(p.id)?.hidden && !stats.get(p.id)?.org);
  const personalIds = new Set(personal.map(p => p.id));
  const files = personalFiles(personal).filter(f => !needle || `${f.title} ${f.projectName}`.toLowerCase().includes(needle));
  const myTasks = tasks.filter(t => t.projectId && personalIds.has(t.projectId) && (!needle || t.title.toLowerCase().includes(needle)));
  const discussions = personal.filter(p=>!needle||p.name.toLowerCase().includes(needle)).map(p=>({id:p.id,projectId:p.id,title:p.name,updatedAt:chats.filter(c=>c.projectId===p.id&&!c.archived).map(c=>c.updatedAt).sort().at(-1)}));
  const projectName = (id: string | null | undefined) => projects.find(p => p.id === id)?.name ?? '';
  const visible = rows.filter(r => !r.archived && !r.hidden);
  const suggested = [...visible].sort((a, b) => Number(b.starred) - Number(a.starred) || (b.open ?? 0) - (a.open ?? 0) || a.name.localeCompare(b.name)).slice(0, 6);
  const tone = (r: Row) => r.archived ? 'faint' : r.paused ? 'warn' : r.status === 'completed' ? 'ok' : r.status === 'cancelled' || r.status === 'backlog' ? 'faint' : 'accent';
  const stateLabel = (r: Row) => r.archived ? 'Archived' : r.paused ? 'Paused' : r.status === 'in_progress' && r.tasks === 0 ? 'Not started' : PROJECT_STATUS_LABEL[r.status];
  const cards = (list: Row[]) => <div className="ph-tiles">{list.map(r => <div className="ph-project" key={r.id}><button type="button" className="ph-tile" data-hidden={r.hidden || undefined} onClick={() => open(r)}>
    <span className="ph-cover"><ProjectCover title={r.name} id={r.id}/><span className="ph-tag" data-tone={tone(r)}><i aria-hidden="true"/>{stateLabel(r)}</span></span>
    <span className="ph-line"><span className="ph-grow"><span className="ph-name">{r.name}</span><small>{r.tasks === null ? (r.detail || 'No goal yet') : `${r.open ?? 0} open of ${r.tasks} ${r.tasks === 1 ? 'task' : 'tasks'}`}{r.org ? ` · ${r.org}` : ''}</small></span></span>
  </button>{r.source==='local'&&<button type="button" className="ph-kanban" aria-label={'Kanban · '+r.name} onClick={()=>onKanban(r.id)}>Kanban</button>}</div>)}</div>;
  const fileRows = (list: PersonalFileRow[]) => list.length === 0 ? <p className="ws-faint ph-empty">No files in your personal projects yet.</p>
    : <ul className="ph-rows">{list.map(f => <li key={`${f.projectId}:${f.id}`}><button type="button" className="ph-row" onClick={() => onOpen(f.projectId,f.id)}><FileText size={16} aria-hidden="true"/><span className="ph-grow"><span className="ph-name">{f.title}</span><small>{f.kind} · {f.projectName}</small></span>{f.at && <small>{dayLabel(f.at.slice(0,10))}</small>}<ChevronRight size={14} aria-hidden="true"/></button></li>)}</ul>;
  const title = (text: string, action?: [string, () => void]) => <div className="ph-title"><h2>{text}</h2>{action && <button type="button" className="ph-link" onClick={action[1]}>{action[0]}</button>}</div>;
  const empty = <ResourceState kind="empty" icon={<FolderClosed size={20}/>} title={needle || statusFilter ? 'No matching projects' : hiddenCount ? 'Every project is hidden' : 'No projects yet'} message={hiddenCount ? 'Use the Hidden filter to bring them back.' : 'A project holds tasks, a Roster of agents that work on them, and the folders they work in.'}>
        {!hiddenCount && !needle && !statusFilter && <button type="button" className="settings-button" onClick={onCreate} {...gatedProps(createGate, 'new-project-reason')}><Plus size={14}/>New project</button>}
      </ResourceState>;
  return <div className="ws-page pp-list ph-home">
    <div className="ph-top"><h1>{NAMES.projects}</h1><span className="ph-spacer"/>
      <label className="pl-search ph-search"><Search size={14} aria-hidden="true"/><input type="search" aria-label="Search projects" placeholder="Search" value={query} onChange={e => setQuery(e.target.value)}/></label>
      <RoleReason gate={createGate} id="new-project-reason"/>
      <Menu.Root>
        <Menu.Trigger className="ph-create pl-create" aria-label="Create" {...gatedProps(createGate, 'new-project-reason')}><Plus size={15}/>Create</Menu.Trigger>
        <Menu.Portal><Menu.Positioner side="bottom" align="end" sideOffset={4} className="ui-menu-positioner"><Menu.Popup className="ui-menu">
          <Menu.Item className="ui-menu-item" disabled={!createGate.allowed} onClick={onCreate}><FolderClosed size={14}/>New project</Menu.Item>
        </Menu.Popup></Menu.Positioner></Menu.Portal>
      </Menu.Root>
    </div>
    <nav className="ph-nav" aria-label="Project views">{HOME_TABS.map((t, i) => <React.Fragment key={t}>{i === 2 && <span className="ph-sep" aria-hidden="true"/>}<button type="button" className="ph-tab" aria-current={t === tab ? 'page' : undefined} onClick={() => t === 'Automations' ? openAutomationsScreen() : setTab(t)}>{t === 'Automations' && <Zap size={14} aria-hidden="true"/>}{t}</button></React.Fragment>)}
      {(tab === 'Suggested' || tab === 'All projects') && <><span className="ph-spacer"/>
        <Tip label="Grid view"><button type="button" className="ph-tab ph-icon" aria-label="Grid view" aria-pressed={grid} onClick={() => setGrid(true)}><LayoutGrid size={15}/></button></Tip>
        <Tip label="List view"><button type="button" className="ph-tab ph-icon" aria-label="List view" aria-pressed={!grid} onClick={() => setGrid(false)}><List size={15}/></button></Tip></>}
    </nav>
    {tab === 'Suggested' && <>
      {title('Continue working', ['All projects', () => setTab('All projects')])}
      {suggested.length === 0 ? empty : grid ? cards(suggested) : <ul className="ph-rows">{suggested.map(r => <li key={r.id}><button type="button" className="ph-row" onClick={() => open(r)}><FolderClosed size={16} aria-hidden="true"/><span className="ph-grow"><span className="ph-name">{r.name}</span><small>{r.detail || 'No goal yet'}</small></span>{r.tasks !== null && <small>{r.tasks} {r.tasks === 1 ? 'task' : 'tasks'}</small>}<span className="ws-chip" data-tone={tone(r)}>{stateLabel(r).toLowerCase()}</span><ChevronRight size={14} aria-hidden="true"/></button></li>)}</ul>}
      {title('Recent files', files.length > 6 ? ['View all', () => setTab('Files')] : undefined)}
      {fileRows(files.slice(0, 6))}
    </>}
    {tab === 'All projects' && <>
    <div className="task-toolbar ph-toolbar">
      <button type="button" className="settings-button secondary" onClick={() => setSort(s => s === 'name' ? 'recent' : 'name')}><ArrowDownUp size={14}/>Sort: {sort === 'name' ? 'Name' : 'Most open'}</button>
      {archived > 0 && <button type="button" className="ws-filter" aria-pressed={showArchived} onClick={() => setShowArchived(v => !v)}>Archived<span>{archived}</span></button>}
      {hiddenCount > 0 && <button type="button" className="ws-filter" aria-pressed={showHidden} onClick={() => setShowHidden(v => !v)}>Hidden<span>{hiddenCount}</span></button>}
      <span className="task-toolbar-spacer"/>
    </div>
    <div className="pl-filters" role="group" aria-label="Filter by status">
      <button type="button" className="ws-filter" aria-pressed={statusFilter === null} onClick={() => setStatusFilter(null)}>All</button>
      {PROJECT_STATUSES.map(st => <button key={st} type="button" className="ws-filter" aria-pressed={statusFilter === st} onClick={() => setStatusFilter(v => v === st ? null : st)}>{PROJECT_STATUS_LABEL[st]}</button>)}
    </div>
    {rows.length === 0 ? empty
      : grid ? cards(rows) : groups.map(group => { const kindLabel = group.rows.some(r => r.source === 'paperclip') ? serverShort() : NAMES.server; return <section key={group.org ?? 'mine'} className="ws-section" aria-label={group.org ? `${group.org} · ${kindLabel}` : 'My projects'}>
        <div className="ws-section-head"><h2 className="ws-group-title">{group.org ? `${group.org} · ${kindLabel}` : 'My projects'}</h2><span className="ws-row-count">{group.rows.length} {group.rows.length === 1 ? 'project' : 'projects'}</span></div>
        {group.rows.length === 0 ? <p className="ws-faint">Projects you make in Muster show here.</p> : <ul className="ws-rows">{group.rows.map(r => <li key={r.id} className="pp-list-item" data-hidden={r.hidden || undefined}><button type="button" className="ws-row pp-list-row" onClick={() => r.source === 'paperclip' ? openHub('project', r.id) : onOpen(r.id)}>
          <span className="pp-icon" aria-hidden="true"><FolderClosed size={14}/></span>
          <span className="ws-row-text"><span className="ws-row-title">{r.name}</span><span className="ws-row-meta">{r.detail || 'No goal yet'}</span></span>
          {r.edited && <span className="ws-chip" data-tone="faint" title="You changed this project’s name or goal here. Importing from Muster Server again keeps your version.">edited here</span>}
          {r.tasks !== null && <span className="ws-row-count">{r.tasks} {r.tasks === 1 ? 'task' : 'tasks'}</span>}
          {r.targetDate && <span className="ws-chip" data-tone={isOverdue(r.status, r.targetDate) ? 'danger' : undefined} title="Target date">{dayLabel(r.targetDate)}</span>}
          {(r.archived || r.paused || r.status !== 'in_progress' || (r.tasks !== null && r.tasks > 0)) && <span className="ws-chip" data-tone={r.archived ? 'faint' : r.paused ? 'warn' : r.status === 'completed' ? 'ok' : r.status === 'cancelled' || r.status === 'backlog' ? 'faint' : 'accent'}>{r.archived ? 'archived' : r.paused ? 'paused' : PROJECT_STATUS_LABEL[r.status].toLowerCase()}</span>}
        </button>
        {r.source === 'local' && <><StarButton starred={r.starred} label={r.name} onToggle={() => mark(r.id, { starred: !r.starred })}/>
          <Tip label={r.hidden ? `Show ${r.name}` : `Hide ${r.name}`}><button type="button" className="icon-button" aria-pressed={r.hidden} aria-label={r.hidden ? `Show ${r.name}` : `Hide ${r.name}`} onClick={() => mark(r.id, { hidden: !r.hidden })}>{r.hidden ? <Eye size={14}/> : <EyeOff size={14}/>}</button></Tip></>}
        </li>)}</ul>}
      </section>; })}
    </>}
    {tab === 'Tasks' && (myTasks.length === 0 ? <p className="ws-faint ph-empty">No tasks in your personal projects.</p>
      : <ul className="ph-rows">{myTasks.map(t => <li key={t.id}><button type="button" className="ph-row" onClick={() => openHub('task', t.id, t.projectId ? { page: 'project', arg: t.projectId } : undefined)}><CheckCircle2 size={16} aria-hidden="true"/><span className="ph-grow"><span className="ph-name">{t.title}</span><small>{t.key} · {projectName(t.projectId)}</small></span><span className="ws-chip">{t.status.replace(/_/g, ' ')}</span><ChevronRight size={14} aria-hidden="true"/></button></li>)}</ul>)}
    {tab === 'Discussions' && (discussions.length === 0 ? <p className="ws-faint ph-empty">No discussions in your personal projects.</p>
      : <ul className="ph-rows">{discussions.map(c => <li key={c.id}><button type="button" className="ph-row" onClick={() => onOpenDiscussion(c.projectId as string)}><MessagesSquare size={16} aria-hidden="true"/><span className="ph-grow"><span className="ph-name">{c.title}</span><small>{c.updatedAt?'Open discussion':'Start discussion'}</small></span><small>{c.updatedAt&&dayLabel(c.updatedAt.slice(0,10))}</small><ChevronRight size={14} aria-hidden="true"/></button></li>)}</ul>)}
    {tab === 'Files' && fileRows(files)}
  </div>;
}

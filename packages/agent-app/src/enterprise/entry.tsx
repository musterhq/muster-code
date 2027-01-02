import {ChatBubble,mentionedAgent} from '../project-studio/ChatBubble';
import type {ThreadDraft} from './ProjectThread';
import {ProjectCatalog} from './ProjectCatalog';
import {usePeek} from '../project-studio/usePeek';
import {Zap as ScheduleIcon} from 'lucide-react';
import {warehouse} from './warehouse-sample';
import { CadPane, type LocalDrawing } from './CadPane';
import { readPlan } from './dxf';
import { NativeFlow } from './NativeFlow';
import { DraftingCompass, Workflow } from 'lucide-react';
import { Browser } from './Browser';
import {
  SquarePen,
  Pin,
  PinOff,
  Puzzle,
  ListFilter,
  Search,
  Ellipsis,
  Plus,
  ChevronDown,
  Check,
  Paperclip,
  Monitor,
  Hand,
  PanelRight,
  PanelLeft,
  X as ClosePanel,
  Maximize2,
  Minimize2,
  ArrowLeft as ReturnIcon,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import {startActiveInterval} from '../renderer/windowActivity';
import { createRoot } from 'react-dom/client';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Building2,
  ChevronRight,
  BookOpen,
  MessageCircle,
  CircleAlert,
  ClipboardList,
  ExternalLink,
  Files,
  FilePenLine,
  Inbox as InboxIcon,
  FolderClosed,
  Link2,
  LockKeyhole,
  LogOut,
  MessagesSquare,
  RefreshCw,
  ShieldCheck,
  UserRound,
  UsersRound,
} from 'lucide-react';
import { BrandMark } from '../renderer/components/BrandMark';
import type { Home, Result, Space } from '../main/enterprise/session';
import { WorkspacePicker } from './WorkspacePicker';
import { WorkMessageActions } from './WorkMessageActions';
import { LocalPreview } from './LocalPreview';
import { FlowProject } from './FlowProject';
import { WorkAttachments } from './WorkAttachments';
import { useWorkShortcuts } from './WorkShortcuts';
import { ComputerPane } from './ComputerPane';
import { WorkLibrary } from './WorkLibrary';
import { WorkAddMenu } from './WorkAddMenu';
import { WorkChatMenu } from './WorkChatMenu';
import { WorkSearch } from './WorkSearch';
import { Reply } from './Reply';
import { AgentAvatar } from './AgentAvatar';
import { Residents } from './Residents';
import { Appearance, usePreferences } from './Appearance';
import { sendsOnEnter } from './preferences';
import { Connections, allowedServices } from './Connections';
import { Records } from './Records';
import { Starters } from './Starters';
import { attachment, canReadRecord, FileCard, DocumentPane, type Preview } from './Documents';
import { Drafts, type DraftSession } from './Drafts';
import { Inbox } from './Inbox';
import { allowanceLine, allowanceSentence, allowanceSpent, allowanceUsage } from './allowance';
import { Orders } from './Orders';
import { ProjectBoard } from './ProjectBoard';
import { WorkspaceRoom } from './WorkspaceRoom';
import { Memory } from './Memory';
import './entry.css';
import './MattermostTask.css';
import './Workspace.css';

declare global {
  interface Window {
    entry: {
      onOpenChat?: (callback:(id:string)=>void)=>()=>void;
      onSearch?: (callback: () => void) => () => void;
      onNewChat?: (callback: () => void) => () => void;
      onBrowser?: (listener: (result: unknown) => void) => () => void;
      run: (op: string, args?: Record<string, string>) => Promise<unknown>;
    };
  }
}
type Tab = 'Agent' | 'Private' | 'Team' | 'Orders' | 'Projects' | 'Memory' | 'Connections' | 'Records' | 'Drafts' | 'Inbox';
const bridgePrefix = 'Mattermost · ';
function taskReview(row: Result['rows'][number], item: Preview | undefined, workspaces: Space[], current: Space) {
  if (row.author !== 'Muster' || row.record_type !== 'Task' || !/^TASK-[A-Za-z0-9-]{1,60}$/.test(row.record_id || ''))
    return undefined;
  const foreign = row.review_workspace || '';
  const target = foreign ? workspaces.find((w) => w.id === foreign && w.id !== current.id) : current;
  if (!target || !canReadRecord(target, 'Task')) return undefined;
  if (!foreign && (item?.kind !== 'record' || item.doctype !== 'Task' || item.id !== row.record_id)) return undefined;
  const task: Preview & { kind: 'record' } = { kind: 'record', id: row.record_id, doctype: 'Task', title: row.record_id };
  return { item: task, space: foreign ? target.id : undefined };
}
function taskTransition(body: string, id: string) {
  const name = id.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');
  const status = '([A-Z][A-Za-z]*(?: [A-Z][A-Za-z]*){0,3})';
  const found =
    new RegExp(`(?:^|[^\\w-])Task ${name}: Status changed from ${status} to ${status}(?=[.\\n]|$)`).exec(body) ||
    new RegExp(`(?:^|[^\\w-])Status changed from ${status} to ${status} for Task ${name}(?![\\w-])`).exec(body);
  return found && found[1] !== found[2] ? { from: found[1], to: found[2] } : undefined;
}
const tabs = {
  Agent: {
    title: 'Agent chat',
    icon: MessageCircle,
    empty: 'How can I help?',
    hint: 'Ask a question about your work.',
    placeholder: 'Ask a question',
  },
  Inbox: { title: 'Inbox', icon: InboxIcon, empty: 'Inbox is empty', hint: '', placeholder: '' },
  Drafts: { title: 'Drafts', icon: FilePenLine, empty: 'No drafts yet', hint: '', placeholder: '' },
  Records: {
    title: 'Records',
    icon: Files,
    empty: 'No records',
    hint: '',
    placeholder: '',
  },
  Connections: {
    title: 'My connections',
    icon: Link2,
    empty: 'No connections available',
    hint: 'Refresh to check which services you can connect.',
    placeholder: '',
  },
  Projects: { title: 'Projects', icon: FolderClosed, empty: 'No assigned project', hint: '', placeholder: '' },
  Memory: {
    title: 'Workspace memory',
    icon: BookOpen,
    empty: 'No suggestions yet',
    hint: 'Suggest something the agent should remember for this workspace.',
    placeholder: '',
  },
  Private: {
    title: 'My notes',
    icon: LockKeyhole,
    empty: 'Keep a note for yourself',
    hint: 'Only you can read these notes in Muster.',
    placeholder: 'Write a private note',
  },
  Team: {
    title: 'Discussion',
    icon: MessagesSquare,
    empty: 'Message your teammates',
    hint: 'Share updates and ask teammates questions here. Use New chat for a private agent conversation.',
    placeholder: 'Message everyone in this workspace',
  },
  Orders: {
    title: 'Purchase orders',
    icon: ClipboardList,
    empty: 'No purchase orders yet',
    hint: 'Orders you can view in this project will appear here.',
    placeholder: '',
  },
};
const teamPollEvery = 4000;
function available(w: Space): Tab[] {
  const grants = {
    Agent: w.agent,
    Inbox: w.inbox,
    Drafts: w.drafts,
    Team: w.team,
    Private: w.private,
    Orders: w.orders,
    Records: w.records && !!w.record_types?.length,
    Projects: w.projects || w.project_catalog,
    Memory: w.learning,
    Connections: allowedServices(w).length > 0,
  };
  return (Object.keys(grants) as Tab[]).filter((tab) => grants[tab]);
}
// Exclude names and content. Reordering a workspace or record type does not change access.
function accessKey(space: Space) {
  return JSON.stringify([
    space.id,
    available(space),space.project_creation,space.project_discussion,space.project_orchestration,space.document_assistance,
    allowedServices(space),
    space.documents,
    space.chat_access,
    space.files, space.drawings, space.nativeFlow, space.browser, [...(space.browser_hosts ?? [])].sort(),
    space.annotations,
    space.reviewer,
    space.records,
    [...(space.record_types ?? [])].sort(),
  ]);
}

function Brand({name="Muster"}:{name?:string}) {
  return (
    <div className="brand">
      <BrandMark size={26} />
      <span title={name}>{name}</span>
    </div>
  );
}
const blocked =
  'Muster couldn’t open your browser. Check that a default browser is set and not blocked by policy, then choose Open sign-in page again.';
function explain(reason: unknown) {
  const message = reason instanceof Error ? reason.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : '';
  return message && !message.startsWith('Unable to complete')
    ? message
    : 'We couldn’t sign you in. Check the address and try again. Your IT team can check that Muster is installed and your account has access.';
}
function App() {
  const [stage, setStage] = useState<'pick' | 'site' | 'wait'>('pick');
  const [site, setSite] = useState(''),
    [error, setError] = useState('');
  const [origin, setOrigin] = useState(''),
    [notice, setNotice] = useState('');
  const [home, setHome] = useState<Home>();
  const version = useRef(0);
  const [alongside, setAlongside] = useState<boolean>();
  useEffect(() => {
    void window.entry.run('alongside').then((value) => {
      if (value) setStage('site');
      setAlongside(!!value);
    });
  }, []);
  function back(next: 'pick' | 'site' = 'pick') {
    version.current++;
    void window.entry.run('clear');
    setError('');
    setNotice('');
    setOrigin('');
    setHome(undefined);
    setStage(next);
  }
  async function signIn() {
    const current = ++version.current;
    setError('');
    setNotice('');
    setOrigin('');
    setStage('wait');
    try {
      const start = (await window.entry.run('signin', { site: site.trim() })) as { origin: string; opened: boolean };
      if (version.current !== current) return;
      setOrigin(start.origin);
      if (!start.opened) setNotice(blocked);
      const result = (await window.entry.run('complete')) as Home | undefined;
      if (version.current === current && result) setHome(result);
    } catch (reason) {
      if (current === version.current) {
        setStage('site');
        setError(explain(reason));
      }
    }
  }
  async function reopen() {
    const current = version.current;
    setNotice('');
    try {
      const again = (await window.entry.run('reopen')) as { origin: string; opened: boolean };
      if (version.current === current && !again.opened) setNotice(blocked);
    } catch (reason) {
      if (version.current === current) setNotice(explain(reason));
    }
  }
  if (alongside === undefined) return null;
  if (home)
    return (
      <Workspace
        home={home}
        origin={origin}
        signOut={() => {
          setSite('');
          back(alongside ? 'site' : 'pick');
        }}
      />
    );
  return (
    <main>
      <header>
        <Brand />
      </header>
      <section key={stage} className="welcome">
        {stage === 'pick' ? (
          <>
            <h1>Welcome to Muster</h1>
            <p>How would you like to work?</p>
            <div className="choices">
              <button onClick={() => setStage('site')}>
                <i>
                  <Building2 />
                </i>
                <span>
                  Sign in to your organisation
                  <small>Join your team. Personal chats stay separate.</small>
                </span>
                <ChevronRight />
              </button>
              <button onClick={() => void window.entry.run('personal')}>
                <i>
                  <UserRound />
                </i>
                <span>
                  Continue as an individual<small>Use personal chats and folders on this device.</small>
                </span>
                <ChevronRight />
              </button>
            </div>
          </>
        ) : stage === 'site' ? (
          <>
            <button className="back" onClick={() => (alongside ? void window.entry.run('personal') : back())}>
              <ArrowLeft />
              {alongside ? 'Back to personal work' : 'Back'}
            </button>
            <h1>Find your organisation</h1>
            <p>Enter your Frappe or ERPNext site. To switch accounts, sign in to that site in your default browser first.</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void signIn();
              }}
            >
              <label htmlFor="site">Work site address</label>
              <input
                id="site"
                autoFocus
                autoCapitalize="none"
                autoCorrect="off"
                maxLength={512}
                aria-invalid={!!error}
                spellCheck={false}
                placeholder="erp.company.com"
                value={site}
                required
                onChange={(e) => {
                  setSite(e.target.value);
                  setError('');
                }}
              />
              {error && (
                <div role="alert">
                  <CircleAlert />
                  {error}
                </div>
              )}
              <button className="primary" disabled={!site.trim()}>
                Continue in your browser <ExternalLink />
              </button>
            </form>
            <small className="tip">
              <LockKeyhole />
              Enter your password only on your organisation’s site.
            </small>
          </>
        ) : (
          <>
            <i className="pulse">
              <Building2 />
            </i>
            <h1>Finish signing in</h1>
            {origin ? (
              <>
                <p role="status">
                  Signing in to <strong>{origin}</strong>. Approve access in your browser and your workspaces will
                  open here.
                </p>
                {notice && (
                  <div role="alert">
                    <CircleAlert />
                    {notice}
                  </div>
                )}
                <button className="primary" onClick={() => void reopen()}>
                  Open sign-in page again <ExternalLink />
                </button>
              </>
            ) : (
              <p role="status">Contacting your organisation’s site…</p>
            )}
            <button className="back" onClick={() => back('site')}>
              <ArrowLeft />
              Change address or try again
            </button>
          </>
        )}
      </section>
    </main>
  );
}

type Mutation = { op: 'project' | 'project_priority' | 'post' | 'propose' | 'review'; args: Record<string, string> };
function firstWorkspace(workspaces: Space[]) {
  return workspaces.find((w) => w.agent) ?? workspaces.find((w) => available(w).length) ?? workspaces[0];
}

function deviceRequest(message:string) {
  const match = /^\s*(?:(?:please|can you|could you)\s+)?use\s+(?:my|this|the)\s+(computer|mac|browser)(?=\s|$|[,.!?])/i.exec(message);
  return match ? match[1].toLowerCase()==='browser' ? 'browser' : 'computer' : undefined;
}

function Workspace({ home, origin, signOut }: { home: Home; origin: string; signOut: () => void }) {
  const [account, setAccount] = useState(home);
  const labels=account.labels ?? {};
  const localName:Record<Tab,string>={Agent:'agent',Private:'notes',Team:'discussion',Projects:'projects',Inbox:'inbox',Memory:'memory',Connections:'connections',Drafts:'drafts',Orders:'orders',Records:'records'};
  const tabTitle=(t:Tab)=>labels[localName[t]] || tabs[t].title;
  useEffect(()=>{
    document.title=labels.app || 'Muster';
    return ()=>{document.title='Muster';};
  },[labels.app]);
  const [accessChange, setAccessChange] = useState<number>();
  const access = React.useMemo(() => JSON.stringify(account.workspaces.map(accessKey).sort()), [account]);
  useEffect(() => {
    if (!accessChange) return;
    const timer = setTimeout(() => setAccessChange(undefined), 6000);
    return () => clearTimeout(timer);
  }, [accessChange]);
  const [selected, setSelected] = useState(() => firstWorkspace(home.workspaces)?.id);
  const threadDrafts=useRef(new Map<string,ThreadDraft>());
  const [tab, setTab] = useState<Tab>();
  const [rows, setRows] = useState<Result['rows']>([]);
  const [busy, setBusy] = useState<'loading' | 'sending' | 'refreshing'>();
  const [error, setError] = useState('');
  const space = account.workspaces.find((w) => w.id === selected) ?? firstWorkspace(account.workspaces);
  const catalogKey = JSON.stringify([account.site_id,account.user,space?.id,account.version,access]);
  const [catalog, setCatalog] = useState<{key:string; rows:Result['rows'] | null}>();
  const skills = catalog?.key === catalogKey ? catalog.rows : undefined;
  const [library,setLibrary] = useState<{key:string;result:Result}>();
  const assigned = library?.key===catalogKey ? library.result : undefined;
  const [reloadSkills, setReloadSkills] = useState(0);
  useEffect(() => {
    if (!space?.agent) return;
    let live = true;
    void window.entry.run('skills',{workspace:space.id}).then(data=>{
      const result=data as Result;
      if (live && result.site_id===account.site_id) setLibrary({key:catalogKey,result});
    }).catch(()=>{if(live)setLibrary(undefined);});
    // A workspace without Flow is a normal setup: no Flow tools, and nothing failed to load.
    if (space.flow === false) setCatalog({key:catalogKey,rows:[]});
    else void window.entry.run('flow_catalog',{workspace:space.id}).then(data => {
      if (!live) return;
      const result=data as Result;
      setCatalog({key:catalogKey,rows:result.site_id===account.site_id ? result.rows : null});
    }).catch(() => {if (live) setCatalog({key:catalogKey,rows:null});});
    return () => {live=false;};
  }, [catalogKey, reloadSkills]);
  const taskTool = !space?.projects && space?.agent && skills?.some(t => t.name === 'hybrowlabs_implementation__get_tasks' && t.confirmation === 'no');
  const options = space ? available(space) : [];
  if (taskTool&&!options.includes('Projects')) options.push('Projects');
  const active = tab && options.includes(tab) ? tab : options[0];
  const detail = active && tabs[active];
  const [preview, setPreview] = useState<Preview>();
  const [expanded, setExpanded] = useState(false);
  const [compact, setCompact] = useState(() => window.innerWidth <= 720);
  const [catalogRefresh,reloadProjects]=useState(0);
  const [collapsed, setCollapsed] = useState(false);
  const [drawer, setDrawer] = useState(false);
  const folded = compact ? !drawer : collapsed;
  const {peek,bindings}=usePeek(folded&&!compact);
  const sidebarToggle = useRef<HTMLButtonElement>(null);
  const sidebarClose = useRef<HTMLButtonElement>(null);
  const [choosing, setChoosing] = useState(false);
  const chatSpaces = account.workspaces.filter((w) => w.agent);
  function closeDrawer() {
    if (compact) {
      setDrawer(false);
      requestAnimationFrame(() => sidebarToggle.current?.focus());
    }
    setChoosing(false);
  }
  useEffect(() => {
    const resize = () => {
      setCompact(window.innerWidth <= 720);
      if (window.innerWidth > 720) setDrawer(false);
    };
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, []);
  useEffect(() => {
    if (drawer) sidebarClose.current?.focus();
  }, [drawer]);
  const [device,setDevice] = useState<{scope:string;mode:'computer'|'browser';inferred?:boolean}>();
  const [action,setAction] = useState<{scope:string;requestId:string;tool:NonNullable<Result['device_tool']>}>();
  const canBrowse=!!(space?.browser || (assigned?.public_web && space?.agent));
  const [flowSpace,setFlowSpace] = useState('');
  const [draftOpen,setDraftOpen]=useState(false);
  const [fileHidden,setFileHidden]=useState(false);
  const draftActive=(active==='Drafts'||active==='Projects')&&draftOpen;
  const flowOpen = !draftActive && !!(space?.nativeFlow && space.agent && flowSpace === space.id);
  useEffect(()=>{setFlowSpace('')},[space?.id]);
  const [web, setWeb] = useState<{ url: string; workspace: string; key: number }>();
  const webOpen = active!=='Drafts' && !!(web && space && canBrowse && web.workspace === space.id);
  const browserSpace = React.useMemo(
    () => (space && webOpen ? { ...space, browser:true, browser_home: web?.url } : null),
    [space, webOpen, web?.url]
  );
  const [badge, setBadge] = useState<{ space: string; count: number }>();
  const [alert, setAlert] = useState(false);
  const prefs = usePreferences(account);
  const lastUpdate = useRef<{ space: string; id: string } | undefined>(undefined);
  const observeInbox = React.useCallback(
    (items: Result['rows']) => {
      if (!space?.inbox) return;
      const previous = lastUpdate.current;
      const id = items[0]?.id || '';
      if (
        id &&
        previous?.space === space.id &&
        previous.id !== id &&
        items[0].read === '0' &&
        active !== 'Inbox'
      )
        setAlert(true);
      lastUpdate.current = { space: space.id, id };
      setBadge({ space: space.id, count: items.filter((r) => r.read === '0').length });
    },
    [space, active]
  );
  useEffect(() => {
    let live = true;
    if (!space?.inbox || active === 'Inbox') {
      setAlert(false);
      return;
    }
    void window.entry
      .run('inbox', { workspace: space.id })
      .then((result) => {
        if (live) observeInbox((result as Result).rows);
      })
      .catch(() => {
        if (live) setBadge(undefined);
      });
    return () => {
      live = false;
    };
  }, [space, active, observeInbox]);
  useEffect(() => {
    setAlert(false);
  }, [space?.id]);
  const closeWeb = () => {
    setWeb(undefined);
    setExpanded(false);
  };
  useEffect(() => {
    function visit(e: Event) {
      const { url, workspace } = (e as CustomEvent<{ url: string; workspace: string }>).detail;
      if (!space?.browser || workspace !== space.id) return;
      const target = new URL(url);
      if (!space.browser_hosts.includes(target.host)) return;
      setExpanded(false);
      setWeb({ url: target.href, workspace, key: Date.now() });
    }
    window.addEventListener('muster:work-link', visit);
    return () => window.removeEventListener('muster:work-link', visit);
  }, [space]);
  useEffect(() => {
    if (web && !webOpen) closeWeb();
  }, [web, webOpen]);
  const [reviewScope, setReviewScope] = useState<string>();
  const reviewSpace = reviewScope
    ? account.workspaces.find((w) => w.id === reviewScope && canReadRecord(w, 'Task'))
    : undefined;
  useEffect(() => {
    if (reviewScope && !reviewSpace) {
      setReviewScope(undefined);
      setPreview(undefined);
    }
  }, [reviewScope, reviewSpace]);
  function showPreview(value?: Preview) {
    setFileHidden(false);
    setWeb(undefined);
    setReviewScope(undefined);
    setAction(undefined);
    setFlowSpace('');
    setLocal(undefined);
    setPreview(value);
    setCad(undefined);
    setExpanded(false);
  }
  const epoch = useRef(0);
  const drafts = useRef(new Map<string, string>());
  const editors = useRef(new Map<string, DraftSession>());
  const [conversation, setConversation] = useState<string>(() => crypto.randomUUID());
  const [history, setHistory] = useState<Result['rows']>([]);
  const liveHistory = React.useMemo(()=>history.filter(r=>r.archived!=='1'),[history]);
  const archived = React.useMemo(()=>history.filter(r=>r.archived==='1'),[history]);
  const [showArchive,setShowArchive]=useState(false);
  const [changing,setChanging]=useState('');
  const changingScope=useRef(0);
  React.useLayoutEffect(()=>{changingScope.current++;setChanging('');setShowArchive(false);},[catalogKey]);
  const [searching, setSearching] = useState(false);
  const [faces, setFaces] = useState(false);
  const [avatar, setAvatar] = useState('');
  const [tools, setTools] = useState(false);
  const scope = JSON.stringify([space?.id, active, active === 'Agent' ? conversation : '']);
  const [popover, pop] = useState<'tools' | 'access' | 'capture' | 'skills'>();
  const [windows, setWindows] = useState<{ id: string; name: string; thumbnail: string }[]>([]);
  const [local,setLocal] = useState<{name:string;data:string}>();
  const [files, setFiles] = useState<{ name: string; data: string }[]>([]);
  const [chatRecord, setChatRecord] = useState<{ space: string; item: Preview & { kind: 'record' } }>();
  const [scheduleInfo,showScheduleInfo]=useState(false);
  const [fileProblem, problem] = useState('');
  const [reading, setReading] = useState(false);

  const filePicker = useRef<HTMLInputElement>(null);
  const folderPicker = useRef<HTMLInputElement>(null);
  const accessModes = [
    ['read-only', 'Read only'],
    ['workspace', 'Ask for approval'],
    ['auto', 'Auto'],
    ['full', 'Full access'],
  ] as const;
  const [modes, setModes] = useState<Record<string, string>>({});
  const maxMode = Math.max(
    0,
    accessModes.findIndex(([id]) => id === space?.chat_access)
  );
  const chosen = accessModes.findIndex(([id]) => id === modes[conversation]);
  const currentMode = accessModes[chosen < 0 || chosen > maxMode ? Math.min(1, maxMode) : chosen]!;
  const [cad, setCad] = useState<LocalDrawing>();
  // A record's drawing opens beside the record, in any tab; a drawing from this device belongs to the chat.
  const cadOpen = !!cad && !!space?.drawings && (active === 'Agent' || !!cad.record) && !webOpen;
  useEffect(() => {
    setCad(undefined);
  }, [scope, space?.drawings]);
  async function pickDrawing() {
    if (!space?.drawings) return;
    const current = generation.current;
    pop(undefined);
    problem('');
    try {
      const drawing = (await window.entry.run('localDrawing', { workspace: space.id })) as {
        name: string;
        source: string;
      } | null;
      if (!drawing || current !== generation.current) return;
      const plan = readPlan(drawing.source);
      showPreview();
      setCad({ name: drawing.name, plan, source:drawing.source });
    } catch {
      if (current === generation.current)
        problem('Couldn’t show this plan. Try an ASCII DXF under 12 MB or check the DWG converter.');
    }
  }
  async function openRecordDrawing(target: { workspace: string; doctype: string; record: string; attachment: string }) {
    if (!space?.drawings || target.workspace !== space.id) return false;
    const current = generation.current;
    problem('');
    try {
      const drawing = (await window.entry.run('recordDrawing', target)) as { name: string; source: string };
      if (current !== generation.current) return false;
      const plan = readPlan(drawing.source);
      setCad({ name: drawing.name, plan, source: drawing.source, record: target.record });
      return true;
    } catch {
      if (current === generation.current)
        problem('Couldn’t show this plan. Try an ASCII DXF under 12 MB or check the DWG converter.');
      return false;
    }
  }
  const record =
    space && active === 'Agent' && chatRecord?.space === space.id && canReadRecord(space, chatRecord.item.doctype)
      ? chatRecord.item
      : undefined;
  const canAdd = !!(space?.files && active === 'Agent' && !record);
  const visibleLocal = canAdd && local && files.includes(local) && !webOpen && !preview && !cadOpen && !flowOpen ? local : undefined;
  useEffect(() => {
    if (local && !visibleLocal) {setLocal(undefined);setExpanded(false);}
  }, [local,visibleLocal]);
  function askAbout(item: Preview & { kind: 'record' }) {
    if (!space?.agent || busy === 'sending') return;
    if (active !== 'Agent') select(space.id, 'Agent');
    setChatRecord({ space: space.id, item });
    requestAnimationFrame(() => composer.current?.focus());
  }
  const generation = useRef(0);
  useEffect(() => {
    generation.current++;
    setFiles([]);
    problem('');
    setReading(false);
    setWindows([]);
    return () => {
      generation.current++;
    };
  }, [scope, canAdd]);
  async function addFiles(items: File[]) {
    if (!canAdd || !items.length || reading) return;
    const epoch = generation.current;
    problem('');
    setReading(true);
    try {
      const candidates = items.filter((f) => !f.webkitRelativePath?.split('/').some((n) => n.startsWith('.')));
      if (
        !candidates.length ||
        files.length + candidates.length > 5 ||
        candidates.some(
          (f) =>
            !f.size ||
            f.name.startsWith('.') ||
            !/\.(pdf|docx|xlsx|pptx|txt|md|tsv|csv|png|jpe?g|webp)$/i.test(f.name)
        ) ||
        candidates.reduce(
          (sum, f) => sum + f.size,
          files.reduce((sum, f) => sum + Math.floor((f.data.length * 3) / 4), 0)
        ) > 5242880 ||
        new Set([...files, ...candidates].map((f) => f.name)).size !== files.length + candidates.length
      )
        throw Error();
      const added = await Promise.all(
        candidates.map(
          (f) =>
            new Promise<{ name: string; data: string }>((ok, bad) => {
              const reader = new FileReader();
              reader.onload = () => ok({ name: f.name, data: String(reader.result).split(',')[1]! });
              reader.onerror = bad;
              reader.readAsDataURL(f);
            })
        )
      );
      if (generation.current === epoch) setFiles([...files, ...added]);
    } catch {
      if (generation.current === epoch)
        problem('Choose up to 5 different PDF, Office, text or image files, 5 MB total.');
    } finally {
      if (generation.current === epoch) setReading(false);
    }
  }
  async function capture(id?: string) {
    if (!space || !canAdd) return;
    const epoch = generation.current;
    try {
      if (!id) {
        const list = (await window.entry.run('captureList', { workspace: space.id })) as typeof windows;
        if (generation.current !== epoch) return;
        if (!list.length) throw Error();
        setWindows(list);
        pop('capture');
        return;
      }
      pop(undefined);
      setWindows([]);
      const image = (await window.entry.run('captureWindow', { workspace: space.id, id })) as string;
      if (generation.current !== epoch || !image.startsWith('data:image/')) return;
      const bytes = Uint8Array.from(atob(image.split(',')[1]!), (ch) => ch.charCodeAt(0));
      await addFiles([new File([bytes], 'Window-' + Date.now() + '.png', { type: 'image/png' })]);
    } catch {
      if (generation.current === epoch) {
        pop(undefined);
        problem('No window available. Check screen recording permission.');
      }
    }
  }
  const buttons = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (popover !== 'capture') setWindows([]);
    if (!popover) return;
    function outside(event: PointerEvent) {
      if (!buttons.current?.contains(event.target as Node)) pop(undefined);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        pop(undefined);
        composer.current?.focus();
      }
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
    };
  }, [popover]);
  const [draft, setDraft] = useState('');
  const [allowance, setAllowance] = useState<{workspace: string; value: Result['budget']}>();
  const budget = active === 'Agent' && allowance?.workspace === space?.id ? allowance?.value : undefined;
  const exhausted = !!budget && allowanceSpent(budget);
  const usage = budget ? allowanceUsage(budget) : 0;
  const [failed, setFailed] = useState<{
    scope: string; message: string; args: Record<string, string>; previous: string; posted?: boolean;
  }>();
  const failure = failed?.scope === scope ? failed : undefined;
  const [listError, setListError] = useState(false);
  const listedTitle = history.find((r) => r.id === conversation)?.title;
  const chatTitle = listedTitle || (active === 'Agent' && (rows.find(r => !r.author)?.body || failure?.args.body ||
    (busy === 'sending' && draft.trim()) || '').slice(0, 72)) || labels.new_chat || 'New chat';
  const archivedChat=active==='Agent'&&history.some(row=>row.id===conversation&&row.archived==='1');
  const bridge = active === 'Agent' && !!listedTitle?.startsWith(bridgePrefix);
  const [review, setReview] = useState(0);
  const portrait = avatar || space?.agent_avatar || 'robot';
  const workspaceId = space?.id;
  const canChat = !!space?.agent;
  useEffect(()=>{
    if(!window.entry.onOpenChat)return;
    void window.entry.run('workContext',{workspace:canChat ? workspaceId||'' : ''}).catch(()=>{});
  },[workspaceId,canChat]);
  useEffect(()=>window.entry.onOpenChat?.(id=>{
    if(canChat && busy!=='sending')resume(id,history.find(c=>c.id===id)?.avatar);
  }),[canChat,busy,history,scope]);
  const [historyVersion, setHistoryVersion] = useState(0);
  useEffect(() => {
    let live = true;
    if (!workspaceId || !canChat) {
      setHistory([]);
      return;
    }
    void window.entry
      .run('chats', { workspace: workspaceId })
      .then((data) => {
        if (live) {
          setHistory((data as Result).rows);
          setListError(false);
        }
      })
      .catch(() => {
        if (live) {
          setHistory([]);
          setListError(true);
        }
      });
    return () => {
      live = false;
    };
  }, [workspaceId, canChat, historyVersion, access]);
  const loadMessages = React.useCallback(async (id: string) => {
    if (!workspaceId || !canChat || !history.some(item => item.id === id)) throw Error('Chat unavailable');
    const result = await window.entry.run('messages', {workspace:workspaceId,visibility:'Agent',conversation:id}) as Result;
    if (result.site_id !== account.site_id) throw Error('Chat unavailable');
    return result.rows;
  }, [workspaceId, canChat, history, account.site_id]);
  function openSearch() {
    if (canChat && busy !== 'sending' && !document.querySelector('dialog[open], .spotlight-panel')) setSearching(true);
  }
  useEffect(() => window.entry.onSearch?.(openSearch), [busy, canChat]);
  useEffect(() => {setSearching(false);}, [workspaceId, access]);
  function newChat() {
    if (busy === 'sending' || !chatSpaces.length || document.querySelector('dialog[open], .spotlight-panel')) return;
    if (space?.agent) resume(crypto.randomUUID());
    else if (chatSpaces.length === 1) select(chatSpaces[0].id, 'Agent');
    else {
      if (compact) setDrawer(true);
      else setCollapsed(false);
      setChoosing(!choosing);
    }
  }
  useEffect(() => window.entry.onNewChat?.(newChat), [space, account, busy, choosing, compact, active, drawer]);
  function resume(id: string, icon = '') {
    if (busy === 'sending' || !space?.agent) return;
    closeDrawer();
    if (flags[id]?.unread)setFlag(id,{unread:false});
    if (id === conversation && active === 'Agent') {
      if (!busy && history.find((r) => r.id === id)?.title.startsWith(bridgePrefix)) {
        if (preview) setReview((n) => n + 1);
        void load();
      }
      composer.current?.focus();
      return;
    }
    epoch.current++;
    setTools(false);
    setSearching(false);
    setAvatar(icon);
    setTab('Agent');
    setRows([]);
    setBusy(undefined);
    setDraft('');
    showPreview();
    setConversation(id);
    requestAnimationFrame(() => composer.current?.focus());
  }
  const list = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const composer = useRef<HTMLTextAreaElement>(null);

  const pendingChat = useRef<{ workspace: string; chat: string } | undefined>(undefined);
  const pendingTask = useRef<{ workspace: string; task: string } | undefined>(undefined);
  useEffect(() => {
    const wanted = pendingChat.current;
    if (!wanted || space?.id !== wanted.workspace) return;
    pendingChat.current = undefined;
    resume(wanted.chat);
  }, [space?.id]);
  function select(id: string, next?: Tab) {
    if (busy === 'sending') return;
    closeDrawer();
    if (space?.id === id && (!next || active === next)) return;
    pendingTask.current = undefined;
    epoch.current++;
    setRows([]);
    setBusy(undefined);
    setDraft('');
    showPreview();
    if (id !== space?.id) {
      setHistory([]);
      setAvatar('');
      setSearching(false);
      setConversation(crypto.randomUUID());
    }
    setTools(false);
    setSelected(id);
    setTab(next);
  }

  function submitMessage() {
    if (archivedChat || !!changing || busy || reading || exhausted || (!draft.trim() && !files.length && !record)) return;
    const args: Record<string,string> = {
      body: draft.trim() || (record ? 'Explain the selected record.' : 'Explain the attached material.'),
      ...(active === 'Agent' ? { access_mode: currentMode[0] } : {}),
      ...(mode ? {device_tools:mode} : {}),
      ...(canAdd && files.length ? { files: JSON.stringify(files) } : {}),
      ...(record ? { record_type: record.doctype, record: record.id } : {}),
    };
    const retry = failure && Object.keys(args).length + 1 === Object.keys(failure.args).length &&
      Object.keys(args).every(key => args[key] === failure.args[key]);
    args.request_id = retry ? failure.args.request_id : crypto.randomUUID();
    setAction(undefined);
    void load({op:'post', args});
  }
  function reconcileTeam(items: Result['rows']) {
    if (!failure || active !== 'Team') return;
    const posted = items.find(r => r.owner === account.user && r.body === failure.args.body && r.delivery);
    if (!posted) return;
    if (posted.delivery === 'waiting') {
      if (!failure.posted) setFailed({...failure, posted:true, message:'Message posted. The agent has not replied. Retry to request only the reply.'});
      return;
    }
    if (posted.delivery !== 'sent') return;
    setFailed(undefined);
    if (drafts.current.get(scope)?.trim() === failure.args.body) {
      drafts.current.delete(scope);
      setDraft('');
    }
  }
  async function load(change?: Mutation, refresh = false) {
    const current = ++epoch.current;
    if (change) follow.current = true;
    setBusy(change ? 'sending' : refresh ? 'refreshing' : 'loading');
    setError('');
    try {
      if (refresh) {
        const next = (await window.entry.run('home')) as Home;
        if (epoch.current !== current) return;
        if (next.user !== home.user || next.site_id !== home.site_id) {
          signOut();
          return;
        }
        if (JSON.stringify(next.workspaces.map(accessKey).sort()) !== access) setAccessChange(current);
        const granted = new Set(
          next.workspaces.flatMap((w) => available(w).map((t) => JSON.stringify([w.id, t])))
        );
        if (taskTool && space && next.workspaces.some(w=>w.id===space.id && w.agent) && account.version===next.version) {
          granted.add(JSON.stringify([space.id,'Projects']));
        }
        const scopeGranted = (key: string) => granted.has(JSON.stringify(JSON.parse(key).slice(0, 2)));
        for (const key of drafts.current.keys()) if (!scopeGranted(key)) drafts.current.delete(key);
        setFailed(previous => previous && scopeGranted(previous.scope) ? previous : undefined);
        setHistoryVersion((v) => v + 1);
        for (const id of editors.current.keys())
          if (!next.workspaces.some(w=>w.drafts&&(w.id===id||(w.project_catalog&&id.startsWith('['+JSON.stringify(w.id)+','))))) editors.current.delete(id);
        const nextSpace = next.workspaces.find((w) => w.id === space?.id);
        if (active === 'Connections' && space && (!nextSpace || accessKey(space) !== accessKey(nextSpace))) {
          setRows([]);
        }
        if (active === 'Memory' && space?.reviewer && !nextSpace?.reviewer) {
          setRows([]);
        }
        setPreview((current) => {
          if (!current) return;
          if (current.kind === 'document') return nextSpace?.documents ? current : undefined;
          return nextSpace && canReadRecord(nextSpace, current.doctype) ? current : undefined;
        });
        if (!nextSpace) {
          setHistory([]);
          setConversation(crypto.randomUUID());
        }
        setAccount(next);
        if (!scopeGranted(scope)) {
          showPreview();
          setRows([]);
          setDraft('');
          setFailed(undefined);
          setAllowance(undefined);
          setTab(undefined);
          return;
        }
        // Newly granted tools must not redirect an open conversation or its draft.
        setTab(active);
      }
      if (!space || !active || (active === 'Projects' && (taskTool||space.project_catalog&&!space.projects)) || active === 'Records' || active === 'Drafts' || active === 'Inbox') return;
      const op =
        change?.op ??
        (active === 'Connections'
          ? 'connections'
          : active === 'Orders'
            ? 'orders'
            : active === 'Projects'
              ? 'project'
            : active === 'Memory'
              ? 'lessons'
              : 'messages');
      const pending = pendingTask.current?.workspace === space.id ? pendingTask.current.task : '';
      if (pending && active === 'Projects') pendingTask.current = undefined;
      const focus =
        active === 'Projects' && !change ? pending || (refresh ? rows[0]?.focus || '' : '') : '';
      const result = (await window.entry.run(op, {
        workspace: space.id,
        ...(focus ? { task: focus } : {}),
        ...(op === 'messages' || op === 'post' ? { visibility: active } : {}),
        ...(active === 'Agent' ? { conversation, avatar: portrait } : {}),
        ...(op === 'messages' && active === 'Team' && failure ? {receipt:failure.args.request_id} : {}),
        ...change?.args,
      })) as Result;
      if (epoch.current !== current) return;
      if (active === 'Agent') {
        setAllowance({workspace:space.id,value:result.budget});
        if (change?.op === 'post' && !result.rows.some(r => r.author)) throw Error('Unconfirmed');
        // A timeout can follow a committed post. A later read may settle it, but never repost it.
        if (!change && failure && result.rows.at(-1)?.author &&
            result.rows.at(-1)?.creation !== failure.previous &&
            result.rows.at(-2)?.owner === account.user && result.rows.at(-2)?.body === failure.args.body) {
          setFailed(undefined);
          if (draft.trim() === failure.args.body) {
            drafts.current.delete(scope);
            setDraft('');
          }
        }
        const latest = result.rows.at(-1);
        const item = latest && attachment(latest, space);
        if (
          change?.op === 'post' &&
          item &&
          !rows.some(
            (row) =>
              row.creation === latest?.creation &&
              row.document_id === latest?.document_id &&
              row.record_id === latest?.record_id
          )
        )
          showPreview(item);
        else
          setPreview((current) =>
            current && result.rows.some((row) => attachment(row, space)?.id === current.id)
              ? current
              : undefined
          );
      }
      if (!change) reconcileTeam(result.rows);
      if (change?.op === 'post') {
        setFailed(undefined);
        setDevice(undefined);
        const tool=result.device_tool;
        if (active==='Agent' && liveAccess.current.scope===scope && tool && change.args.device_tools && space) {
          if (tool.action==='computer' && change.args.device_tools==='computer' && liveAccess.current.computerAllowed) {
            setAction({scope,tool,requestId:change.args.request_id});
          } else if(change.args.device_tools==='browser' && liveAccess.current.canBrowse) {
            if(tool.action==='read_page')setAction({scope,tool,requestId:change.args.request_id});
            else if(tool.action==='open_url'||tool.action==='search'){
              showPreview();
              setWeb({workspace:space.id,url:tool.action==='open_url'?tool.target:'https://html.duckduckgo.com/html/?'+new URLSearchParams({q:tool.target}),key:Date.now()});
            }
          }
        }
        if (active === 'Agent') setHistoryVersion((v) => v + 1);
        drafts.current.delete(scope);
        setFiles([]);
        setChatRecord(undefined);
        problem('');
        setDraft('');
        follow.current = true;
        composer.current?.focus();
      }
      setRows(result.rows);
    } catch (reason) {
      if (epoch.current !== current) return;
      if (change?.op === 'post' && (active === 'Agent' || active === 'Team') && space) {
        try {
          const fresh = (await window.entry.run('home')) as Home;
          if (epoch.current !== current) return;
          const verified = fresh.workspaces.find((s) => s.id === space.id);
          if (
            fresh.site_id === account.site_id &&
            fresh.user === account.user &&
            verified && (active === 'Agent' ? verified.agent : verified.team) &&
            accessKey(space) === accessKey(verified)
          ) {
            setAccount(fresh);
            const detail = reason instanceof Error ? reason.message : '';
            const message = /^(You've used|This workspace has used) /.test(detail)
              ? detail + ' Ask your administrator if you need more.'
              : detail.includes('remaining daily model budget')
              ? 'This request exceeds your remaining daily model budget. Try a smaller request, wait for the daily reset or ask your administrator to raise the workspace limit.'
              : detail.includes('model could not answer')
                ? 'The assigned model could not answer. Try again or ask your administrator to check the model connection.'
                : 'Delivery unconfirmed. Check the conversation before retrying. Your draft is still here.';
            setFailed({scope, message, args:change.args, previous:rows.at(-1)?.creation || ''});
            return;
          }
        } catch {
          /* A failed rights check must clear the view. */
        }
      }
      showPreview();
      setFailed(undefined);
      setAllowance(undefined);
      drafts.current.clear();
      editors.current.clear();threadDrafts.current.clear();
      setRows([]);
      setAccount({ ...home, workspaces: [] });
      setDraft('');
      setTab(undefined);
      setError(
        change
          ? 'We couldn’t confirm your change. Refresh to check before trying again.'
          : 'We couldn’t verify your access. Check your connection and refresh, or sign in again.'
      );
    } finally {
      if (epoch.current === current) setBusy(undefined);
    }
  }

  useEffect(() => {
    follow.current = true;
    setFaces(false);
    pop(undefined);
    setDraft(drafts.current.get(scope) ?? '');
    if (space && active) void load();
    return () => {
      epoch.current++;
    };
  }, [scope]);
  useEffect(() => {
    const check = () => {
      if (!busy && document.visibilityState === 'visible') void load(undefined, true);
    };
    let activeCheck = true,
      checking = false;
    const stopPolicy = startActiveInterval(async () => {
      if (!account.version || busy || checking || document.visibilityState !== 'visible') return;
      checking = true;
      try {
        const result = (await window.entry.run('access_version', {})) as Result;
        const cursor = result.rows[0];
        if (activeCheck && (cursor?.version !== account.version || (cursor?.sync || '') !== (account.sync || ''))) check();
      } catch {
        if (activeCheck) check();
      } finally {
        checking = false;
      }
    }, 2500, 'visible');
    const stopTimer = startActiveInterval(check, 30000, 'visible');
    window.addEventListener('focus', check);
    return () => {
      activeCheck = false;
      stopPolicy();
      stopTimer();
      window.removeEventListener('focus', check);
    };
  }, [scope, busy, access, account.version, account.sync]);
  useEffect(() => {
    if (active !== 'Team' || !space?.team || busy) return;
    const workspace = space.id, at = epoch.current;
    let alive = true, reading = false;
    const stopTimer = startActiveInterval(async () => {
      if (reading || document.visibilityState !== 'visible') return;
      reading = true;
      try {
        const result = (await window.entry.run('messages', { workspace, visibility: 'Team', ...(failure ? {receipt:failure.args.request_id} : {}) })) as Result;
        if (alive && epoch.current === at && result.site_id === account.site_id && Array.isArray(result.rows)) {
          reconcileTeam(result.rows);
          setRows(previous => JSON.stringify(previous) === JSON.stringify(result.rows) ? previous : result.rows);
        }
      } catch {
        /* The next access check reports lost access. */
      } finally {
        reading = false;
      }
    }, teamPollEvery, 'visible');
    return () => {
      alive = false;
      stopTimer();
    };
  }, [scope, busy, account.site_id, failure]);
  async function chooseSkill(kind:'skill'|'plugin'|'assigned', id?:string) {
    if (!space || busy || reading || active!=='Agent' || bridge) return;
    const current=generation.current;
    pop(undefined);
    setReading(true);
    try {
      const selected = kind==='assigned'
        ? ((await window.entry.run('skills',{workspace:space.id})) as Result).rows.find(row=>row.id===id)
        : await window.entry.run('personalSkill',{workspace:space.id,kind}) as {name:string;content:string}|null;
      if (generation.current!==current || selected===null) return;
      if (!selected) throw Error();
      const instructions='instructions' in selected ? selected.instructions : selected.content;
      const next='Apply '+selected.name+':\n'+instructions+'\n\n'+(composer.current?.value || '');
      if(next.length>4000){problem('Shorten the draft or choose a shorter skill.');return;}
      drafts.current.set(scope,next);setDraft(next);problem('');
      requestAnimationFrame(()=>composer.current?.focus());
    } catch {
      if (generation.current===current) problem('Couldn’t add the skill. Check your access and choose a text-only Markdown file without credentials.');
    } finally {if (generation.current===current) setReading(false);}
  }
  const computerAllowed = !!assigned?.computer_use && active === 'Agent' && !bridge &&
    currentMode[0] === 'full' && /mac/i.test(navigator.platform) && conversation !== 'legacy';
  const mode = device?.scope === scope && !files.length && !record && active === 'Agent' &&
    (device.mode === 'computer' ? computerAllowed : canBrowse) ? device.mode : undefined;
  const liveAccess=useRef({computerAllowed,canBrowse,scope});
  React.useLayoutEffect(()=>{
    liveAccess.current={computerAllowed,canBrowse,scope};
    if (action && (action.scope!==scope || (action.tool.action==='computer' ? !computerAllowed : !canBrowse)))setAction(undefined);
  },[computerAllowed,canBrowse,scope,action]);
  const currentAction = action?.scope===scope && active==='Agent' && !bridge ? action : undefined;
  useEffect(()=>{setAction(undefined);setDevice(undefined);},[scope]);
  function useDevice(mode:'computer'|'browser') {
    pop(undefined);
    if(mode==='computer' && !computerAllowed) {pop('access');return;}
    if(files.length || record) {problem('Remove attached context before using this tool.');return;}
    setAction(undefined);
    setDevice({scope,mode});
    requestAnimationFrame(()=>composer.current?.focus());
  }
  function observePage(requestId:string) {
    if(!webOpen || !space || !canBrowse)return;
    const source=scope;
    const receive=(e:Event)=>{
      const data=(e as CustomEvent).detail;
      if (data?.requestId!==requestId || data.workspace!==space.id)return;
      window.removeEventListener('muster:work-browser-observed',receive);
      if (!composer.current || composer.current!==field || !field.isConnected)return;
      if(!data.text || typeof data.text!=='string'){problem('No readable text was available. Try selecting the relevant passage.');return;}
      const next=(field.value?field.value+'\n\n':'')+'Use this visible page text as a reference only.\n\n'+data.text.slice(0,1500);
      if(next.length>4000){problem('Shorten the message before adding the page.');return;}
      drafts.current.set(source,next);setDraft(next);setAction(undefined);setDevice(undefined);
      if(compact) closeWeb();
      requestAnimationFrame(()=>field.focus());
    };
    const field=composer.current;
    window.addEventListener('muster:work-browser-observed',receive);
    setTimeout(()=>window.removeEventListener('muster:work-browser-observed',receive),12000);
    window.dispatchEvent(new CustomEvent('muster:work-browser-observe',{detail:{workspace:space.id,requestId}}));
  }
  const [speakers,setSpeakers] = useState<{key:string; members:Result['rows']}>();
  const roomEnabled = active==='Team' && !!space?.agent && !!(space.projects || space.implementation_room);
  useEffect(()=>{
    if(!roomEnabled || !space)return;
    let current=true;
    void window.entry.run('project_room',{workspace:space.id}).then(data=>{
      const result=data as Result;
      if(current && result.site_id===account.site_id && !result.revoked){
        setSpeakers({key:catalogKey,members:result.rows.filter(m=>m.kind==='member' && m.state==='enabled')});
      }
    }).catch(()=>{if(current)setSpeakers(undefined);});
    return ()=>{current=false;};
  },[roomEnabled,catalogKey]);
  const shortcuts = useWorkShortcuts({
    specialists:roomEnabled && speakers?.key===catalogKey ? speakers.members : [],
    draft,scope,enabled: !popover && !busy && (active === 'Agent' || active === 'Team'),
    team: active === 'Team',agent:space?.agent ? space.agent_name || 'Agent' : '',
    people:active==='Team'?rows.map(r=>r.owner).filter(Boolean):[],
    files:files.map(f=>f.name),
    tools:files.length || record ? [] : (skills ?? []).filter(t=>t.confirmation==='no'||currentMode[0]!=='read-only')
      .map(t=>({name:t.name.split('__').at(-1)!,description:t.description,insert:'Use '+t.name+' for this request.'})),
    assigned:(assigned?.rows??[]).map(t=>({id:t.id,name:t.name,description:t.description})),
    selectSkill:id=>void chooseSkill('assigned',id),
    update:(text,caret)=>{
      drafts.current.set(scope,text);setDraft(text);
      const field=composer.current;
      requestAnimationFrame(()=>{if(field&&field===composer.current){field.focus();field.setSelectionRange(caret,caret);}});
    },
    commands:{
      new:!!chatSpaces.length&&['New private chat',newChat],
      search:!!space?.agent&&['Search chats',openSearch],
      project:!!space&&options.includes('Projects')&&['Open the project board',()=>select(space.id,'Projects')],
      inbox:!!space?.inbox&&['Open Inbox',()=>select(space.id,'Inbox')],
      team:!!space?.team&&active!=='Team'&&['Open shared team chat',()=>select(space.id,'Team')],
      browser:!!space&&active!=='Drafts'&&canBrowse&&['Open the work browser',()=>{showPreview();setWeb({workspace:space.id,url:'',key:Date.now()});}],
      access:active==='Agent'&&['View chat permissions',()=>pop('access')],
      web:canBrowse&&active==='Agent'&&['Browser use',()=>useDevice('browser')],
      computer:active==='Agent'&&!!assigned?.computer_use&&['Computer use',()=>useDevice('computer')],
      skills:active==='Agent'&&['Skills & plugins',()=>pop('skills')],
      files:canAdd&&['Files and folders',()=>filePicker.current?.click()],
    },
  });
  const pinKey=JSON.stringify(['work-pins',account.site_id,account.user,space?.id]);
  const [pinState,setPinState]=useState<{key:string;ids:string[]}>();
  const pins=pinState?.key===pinKey?pinState.ids:[];
  const flagsKey='chat-flags:'+pinKey;
  type ChatFlag={unread?:boolean;snoozed?:string};
  const [flagState,setFlagState]=useState<{key:string;flags:Record<string,ChatFlag>}>();
  const flags = flagState?.key===flagsKey ? flagState.flags : {};
  const [showSnoozed,setShowSnoozed]=useState(false);
  useEffect(()=>{
    const restored:Record<string,ChatFlag>={};
    try{
      const stored=JSON.parse(localStorage.getItem(flagsKey)||'{}');
      for(const [id,data] of Object.entries(stored as Record<string,ChatFlag>).slice(0,1000)){
        if(!/^(?:legacy|[a-f0-9-]{36})$/i.test(id)||!data)continue;
        restored[id]={unread:data.unread===true,snoozed:typeof data.snoozed==='string'?data.snoozed:undefined};
      }
    }catch{/* Corrupt local preferences must not prevent signing in. */}
    setFlagState({key:flagsKey,flags:restored});setShowSnoozed(false);
  },[flagsKey]);
  function setFlag(id:string,patch:ChatFlag) {
    const next={...flags,[id]:{...flags[id],...patch}};
    if(!next[id].unread&&!next[id].snoozed)delete next[id];
    setFlagState({key:flagsKey,flags:next});
    try{localStorage.setItem(flagsKey,JSON.stringify(next));}catch{/* Keep it until sign out. */}
  }
  const sleeping=(r:Result['rows'][number])=>!!r.updated&&flags[r.id]?.snoozed===r.updated;
  const visibleHistory=liveHistory.filter(r=>!sleeping(r));
  const [showPinned,setShowPinned]=useState(true);
  const [recentFirst,setRecentFirst]=useState(true);
  const [taskFocus,setTaskFocus]=useState('');
  const [matches,setMatches]=useState<{key:string;tasks:Result['rows'];comments:Result['rows'];decisions:Result['rows']}>();
  useEffect(()=>{
    try {
      const saved=JSON.parse(localStorage.getItem(pinKey)||'[]');
      setPinState({key:pinKey,ids:Array.isArray(saved)?saved.filter(id=>typeof id==='string').slice(0,200):[]});
    }catch{setPinState(undefined);}
    setTaskFocus('');
  },[pinKey]);
  function togglePin(id:string) {
    const selected=pins.includes(id)?pins.filter(p=>p!==id):[id,...pins].slice(0,200);
    setPinState({key:pinKey,ids:selected});
    try {localStorage.setItem(pinKey,JSON.stringify(selected));}catch{/* keep the session pin */}
  }
  const wantsDiscussion = !!space?.team && active==='Agent' && !rows.length && !!account.team_widgets?.includes('discussion');
  const wantsTasks = options.includes('Projects') && active==='Agent' && !rows.length && !!account.team_widgets?.includes('tasks');
  useEffect(()=>{
    if(!(searching||wantsDiscussion||wantsTasks) || !space?.agent){setMatches(undefined);return;}
    let live=true;
    const read=async(op:string,extra:Record<string,string>={})=>{
      try{
        const value=await window.entry.run(op,{workspace:space.id,...extra}) as Result;
        return value.site_id===account.site_id?value.rows:[];
      }catch{return [];}
    };
    void Promise.all([
      !(searching||wantsTasks)?[]:taskTool?read('implementationTasks'):space.projects?read('project').then(r=>r.slice(1)):[],
      space.team&&(searching||wantsDiscussion)?read('messages',{visibility:'Team'}):[],
      searching&&space.inbox&&account.can_review_flow!==false?read('flow_pending'):[]
    ]).then(([tasks,comments,decisions])=>{if(live)setMatches({key:catalogKey,tasks,comments,decisions});});
    return ()=>{live=false;};
  },[searching,catalogKey,taskTool,wantsDiscussion,wantsTasks]);
  const scoped = matches?.key===catalogKey ? matches : undefined;
  const searchable: NonNullable<React.ComponentProps<typeof WorkSearch>['items']>[number][]=[];
  if(searching&&space?.agent) {
    searchable.push({scope:'agents',id:space.id,title:space.agent_name||'Agent',location:space.name,open:newChat});
    if(options.includes('Projects'))searchable.push({scope:'projects',id:space.id,title:space.name,open:()=>select(space.id,'Projects')});
    for(const t of scoped?.tasks??[]) {
      const open=()=>{
        setTaskFocus(t.id);
        if(taskTool)select(space.id,'Projects');
        else if(active==='Projects')void load({op:'project',args:{task:t.id}});
        else {select(space.id,'Projects');pendingTask.current={workspace:space.id,task:t.id};}
      };
      searchable.push({scope:'tasks',id:t.id,title:t.id+' · '+t.title,location:t.status,open});
      if(t.evidence)searchable.push({scope:'outputs',id:t.id,title:t.evidence,location:t.id,open});
    }
    for(const [index,row] of (scoped?.comments??[]).entries())if(row.body)searchable.push({scope:'comments',id:String(index),
      title:row.body.slice(0,160),location:row.owner,open:()=>select(space.id,'Team')});
    for(const [index,row] of (scoped?.decisions??[]).entries())if(row.title)searchable.push({scope:'decisions',id:row.request_id||String(index),
      title:row.title,location:row.status,open:()=>select(space.id,'Inbox')});
    if(canAdd) for(const file of files)searchable.push({scope:'documents',id:file.name,title:file.name,location:'Attached',
      open:()=>{showPreview();setLocal(file);}});
  }
  const [libraryScope,setLibraryScope]=useState('');
  const openSkillMenu=()=>{
    if(!space?.agent || busy==='sending')return;
    if (webOpen) closeWeb();
    setLibraryScope(catalogKey);
  };
  type LibraryIntent = {kind:'skill'|'assigned'|'plugin';id?:string} | {kind:'device';mode:'computer'|'browser'};
  const deferredSkill=useRef<{scope:string;intent:LibraryIntent}|undefined>(undefined);
  function takeSkill(intent:LibraryIntent) {
    if(intent.kind==='device')useDevice(intent.mode);
    else void chooseSkill(intent.kind,intent.id);
  }
  function privateSkill(intent:LibraryIntent) {
    if (!space?.agent || busy==='sending')return;
    if(active!=='Agent'||bridge) {
      const id=crypto.randomUUID();
      deferredSkill.current={scope:JSON.stringify([space.id,'Agent',id]),intent};
      resume(id);
    } else {closeDrawer();takeSkill(intent);}
  }
  useEffect(()=>{
    const pending=deferredSkill.current;
    if(!pending)return;
    if(pending.scope!==scope){deferredSkill.current=undefined;return;}
    if(busy||reading)return;
    const handle=requestAnimationFrame(()=>{
      if(deferredSkill.current!==pending)return;
      deferredSkill.current=undefined;
      takeSkill(pending.intent);
    });
    return ()=>cancelAnimationFrame(handle);
  },[scope,busy,reading]);
  async function changeChat(row:Result['rows'][number],action:'rename'|'archive'|'restore',title='') {
    if(!space?.agent || row.editable!=='1' || busy==='sending' || changing) throw Error('Chat unavailable');
    const current=changingScope.current;
    setChanging(row.id);
    try{
      const result=await window.entry.run('chat_action',{workspace:space.id,conversation:row.id,action,title}) as Result;
      if (current!==changingScope.current)return;
      const next=result.rows[0];
      if(result.site_id!==account.site_id||!next||next.id!==row.id||!next.title||
        !['0','1'].includes(next.archived))throw Error('The change was not confirmed.');
      setHistory(items=>items.map(r=>r.id===row.id?{...r,title:next.title,archived:next.archived}:r));
      if(action==='archive'){
        if(pins.includes(row.id))togglePin(row.id);
        setFlag(row.id,{unread:false,snoozed:undefined});
      }
      if(action==='restore')setShowArchive(false);
      setHistoryVersion(v=>v+1);
    }finally{if(current===changingScope.current)setChanging('');}
  }
  const renderHistory=(row:Result['rows'][number])=>{
    const isArchived=row.archived==='1',editable=row.editable==='1'&&row.id!=='legacy'&&!row.title.startsWith(bridgePrefix);
    return <WorkChatMenu key={JSON.stringify([pinKey,row.id])} title={row.title} active={active==='Agent'&&conversation===row.id}
      disabled={busy==='sending'||!!changing} pinned={pins.includes(row.id)} archived={isArchived}
      onOpen={()=>resume(row.id,row.avatar)} onPin={isArchived?undefined:()=>togglePin(row.id)}
      onRename={editable?title=>changeChat(row,'rename',title):undefined}
      onArchive={editable?()=>changeChat(row,isArchived?'restore':'archive'):undefined}
      unread={!!flags[row.id]?.unread} snoozed={sleeping(row)}
      onToggleUnread={!isArchived?()=>setFlag(row.id,{unread:!flags[row.id]?.unread}):undefined}
      onSnooze={!isArchived&&row.updated?()=>setFlag(row.id,{snoozed:sleeping(row)?undefined:row.updated}):undefined}
      onCopyId={()=>navigator.clipboard.writeText(row.id)}
      onCopyMarkdown={async()=>{
        const version=changingScope.current;
        const messages=await loadMessages(row.id);
        if(!messages.length||version!==changingScope.current)throw Error('Access changed');
        const text=messages.map(m=>'**'+(m.author || 'You')+'**\n\n'+m.body).join('\n\n');
        await navigator.clipboard.writeText('# '+row.title+'\n\n'+text);
      }}
      onCopyTitle={()=>navigator.clipboard.writeText(row.title)} onNewChat={newChat} labels={labels}/>;
  };
  const fileActive=!!(cadOpen||visibleLocal||draftActive);
  const workPaneOpen=fileActive?!fileHidden:webOpen;
  useEffect(()=>{if(!fileActive)setFileHidden(false)},[fileActive,scope]);
  const typingAgent=active==='Team'&&space?.agent?mentionedAgent(draft,[{id:'',name:space.agent_name||'Agent'},...(speakers?.key===catalogKey?speakers.members.map(m=>({id:m.id,name:m.name})):[])]):undefined;
  const chat = active === 'Agent' || active === 'Private' || active === 'Team';
  useEffect(() => {
    if (chat && follow.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [rows, chat, busy]);

  return (
    <div
      className={[
        'shell',
        preview || webOpen || (!fileHidden&&(cadOpen || visibleLocal)) || flowOpen ? 'with-preview' : '',
        fileActive&&fileHidden?'file-collapsed':'',
        expanded && (preview || webOpen || cadOpen || visibleLocal) ? 'expanded' : '',
        folded ? 'sidebar-folded' : '',
      ].join(' ')}
    >
      {libraryScope===catalogKey && space?.agent && (
        <WorkLibrary space={space} user={account.user} labels={labels} key={catalogKey} name={space.name} library={assigned} tools={skills} browser={canBrowse}
          computer={!!assigned?.computer_use} editable={currentMode[0]!=='read-only'} hasContext={!!files.length||!!record}
          close={()=>setLibraryScope('')} refresh={()=>{setCatalog(undefined);setLibrary(undefined);setReloadSkills(n=>n+1);}}
          useTool={name=>{
            const text='Use '+name+' for this request. ';
            if(active!=='Agent'||bridge) {
              const id=crypto.randomUUID(); drafts.current.set(JSON.stringify([space.id,'Agent',id]),text);
              resume(id);
            } else {
              if((text+draft).length>4000){problem('Shorten your draft before adding a tool.');return;}
              closeDrawer();drafts.current.set(scope,text+draft);setDraft(text+draft);
              requestAnimationFrame(()=>composer.current?.focus());
            }
          }}
          useSkill={(kind,id)=>privateSkill({kind,id})}
          useDevice={kind=>privateSkill({kind:'device',mode:kind})}/>
      )}
      {searching && space?.agent && (
        <WorkSearch key={JSON.stringify([account.site_id,account.user,space.id,account.version])}
          labels={labels} items={searchable} actions={[
            {id:'new-chat',title:labels.new_chat||'New chat',shortcut:'⌘N',run:newChat},
            ...(canAdd?[
              {id:'open-folder',title:'Open folder',shortcut:'⌘O',run:()=>folderPicker.current?.click()},
              {id:'search-files',title:'Search files',shortcut:'⌘P',run:()=>filePicker.current?.click()},
            ]:[]),
          ]}
          workspace={space.name} history={liveHistory} unavailable={listError} loadMessages={loadMessages}
          onSelect={id => resume(id,history.find(r => r.id === id)?.avatar)}
          onClose={() => setSearching(false)}/>
      )}
      {drawer && <div className="drawer-shade" aria-hidden onClick={closeDrawer} />}
      <aside {...bindings} data-peek={peek} onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.currentTarget.querySelector('dialog[open]')) {
          if (choosing) setChoosing(false);
          else closeDrawer();
        }
      }}>
        <div className="managed-brand">
          <Brand name={labels.app}/>
          {space?.agent && <>
            <button title="Sort chats" aria-label="Sort chats" aria-pressed={!recentFirst} onClick={()=>setRecentFirst(v=>!v)}><ListFilter/></button>
            <button title="Search (⌘K)" aria-label="Open search" onClick={openSearch}><Search/></button>
          </>}
          <button title={folded?"Pin sidebar":"Hide sidebar"} aria-label={folded?"Pin sidebar":"Hide sidebar"} ref={sidebarClose} onClick={() => compact ? closeDrawer() : setCollapsed(!collapsed)}>
            <PanelLeft />
          </button>
        </div>
        <nav aria-label="Conversations" className="conversation-list">
          {account.workspaces.length > 1 ? (
            <WorkspacePicker label={labels.workspace} spaces={account.workspaces} value={space?.id ?? ''} disabled={busy === 'sending'}
              onChange={id => select(id)} />
          ) : (
            <small className="single-space" title={space?.name || account.name}>
              <Building2 /> <span>{space?.name || account.name}</span>
            </small>
          )}
          {space?.inbox && <button aria-label={tabTitle('Inbox')} aria-pressed={active==='Inbox'} disabled={busy==='sending'}
            onClick={()=>select(space.id,'Inbox')}><InboxIcon/>{tabTitle('Inbox')}
            {badge?.space===space.id&&badge.count>0&&<small className="unread-count">{badge.count}</small>}</button>}
          {chatSpaces.length > 0 ? (
            <>
              <button aria-label={labels.new_chat||"New chat"} title={labels.new_chat||"New chat"} disabled={busy === 'sending'} aria-expanded={!space?.agent && chatSpaces.length > 1 ? choosing : undefined}
                aria-pressed={active==='Agent' && !listedTitle && !rows.length}
                onClick={newChat}>
                <SquarePen />
                {labels.new_chat||'New chat'}
              </button>
              {!space?.agent && chatSpaces.length === 1 && (
                <small className="chat-destination">Opens in {chatSpaces[0].name}</small>
              )}
              {choosing && !space?.agent && chatSpaces.length > 1 && (
                <div className="chat-targets" role="group" aria-label="Choose a chat workspace">
                  {chatSpaces.map((target) => (
                    <button key={target.id} onClick={() => select(target.id, 'Agent')}>
                      <MessageCircle /><span>{target.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : space && (
            <div className="chat-access">
              <strong>Agent chat unavailable</strong>
              <p>Ask your administrator for chat access or sign in with a different work account.</p>
              <button onClick={signOut}>Switch account <ArrowRight /></button>
            </div>
          )}
          {space?.agent && (
            <>
              <button type="button" aria-label={labels.search||'Search chats'} aria-haspopup="dialog" aria-keyshortcuts="Meta+K Control+K"
                title={(labels.search||"Search chats")+" (⌘K)"} onClick={openSearch} disabled={busy === 'sending'}>
                <Search /><span>{labels.search||'Search chats'}</span>
              </button>
            </>
          )}
          {space &&
            options
              .filter((t) => t === 'Private' || t === 'Projects' || t === 'Memory' || t === 'Drafts')
              .map((t) => {
                const Icon = tabs[t].icon;
                return (
                  <button
                    key={t}
                    disabled={busy === 'sending'}
                    aria-label={tabTitle(t)}
                    title={tabTitle(t)}
                    aria-pressed={active === t || (t==='Projects' && active==='Team')}
                    onClick={() => select(space.id, t)}
                  >
                    <Icon />
                    {t === 'Memory' ? labels.memory || 'Memory' : tabTitle(t)}
                  </button>
                );
              })}
          {space && (!space.agent||!(Number.isSafeInteger(space.resident_limit)&&(space.resident_limit??0)>0))&&
            <><button type="button" aria-label="Automations" aria-expanded={scheduleInfo} title="Scheduled agents are unavailable in this workspace" onClick={()=>showScheduleInfo(open=>!open)}><ScheduleIcon/>Automations</button>
            {scheduleInfo&&<p className="schedule-policy" role="status">{account.user==='Administrator'?'Scheduled agents require an employee account. Frappe does not run scheduled agents as Administrator.':'Automations are unavailable. Ask your workspace administrator to enable agents and set a positive scheduled agent limit in Frappe.'}</p>}</>}
          {space?.agent && (
            <>
              {Number.isSafeInteger(space.resident_limit) && (space.resident_limit ?? 0) > 0 &&
                <Residents key={account.site_id + ':' + account.user + ':' + space.id} space={space} site={account.site_id}
                  disabled={busy === 'sending'} onHome={setAccount}/>}
              {visibleHistory.some(r=>pins.includes(r.id)) && <>
                <button className="pin-label" aria-expanded={showPinned} onClick={()=>setShowPinned(!showPinned)}>
                  <ChevronDown/><Pin/>{labels.pinned||'Pinned'}
                </button>
                {showPinned && visibleHistory.filter(r=>pins.includes(r.id)).map(renderHistory)}
              </>}
              <small>{labels.chats||'Chats'}</small>
              {!listError && !liveHistory.length && <p className="history-hint">Your conversations will appear here.</p>}
              {listError && <button onClick={() => setHistoryVersion((v) => v + 1)}>Retry chat history</button>}
              {(recentFirst ? visibleHistory : [...visibleHistory].sort((a,b)=>a.title.localeCompare(b.title)))
                .filter(r=>!pins.includes(r.id)).map(renderHistory)}
              {liveHistory.some(sleeping)&&<>
                <button className="pin-label" aria-expanded={showSnoozed} onClick={()=>setShowSnoozed(!showSnoozed)}>
                  <ChevronDown/>Snoozed <span>{liveHistory.filter(sleeping).length}</span>
                </button>
                {showSnoozed&&liveHistory.filter(sleeping).map(renderHistory)}
              </>}
              {!!archived.length && <>
                <button className="pin-label" aria-expanded={showArchive} onClick={()=>setShowArchive(!showArchive)}>
                  <ChevronDown/>Archived <span>{archived.length}</span>
                </button>
                {showArchive&&archived.map(renderHistory)}
              </>}
            </>
          )}
        </nav>
        <div className="work-identity" title={account.user + ' · ' + origin}>
          <b aria-hidden>{account.user.slice(0, 1).toUpperCase()}</b>
          <div><strong>{account.user}</strong><small>{origin ? new URL(origin).host : account.name}</small></div>
        </div>
        <div className="account">
          <Appearance
            origin={origin}
            home={account} inbox={!!space?.inbox} drafts={!!space?.drafts}
            prefs={prefs}
            connections={!!space && available(space).includes('Connections')}
            openConnections={() => space && select(space.id, 'Connections')}
          />
          <button title={labels.sign_out||'Sign out'} aria-label={labels.sign_out||'Sign out'} onClick={signOut}>
            <LogOut />
          </button>
        </div>
        {space?.agent && <button title={labels.skills||"Skills & plugins"} className="work-footer" disabled={busy==='sending'} onClick={openSkillMenu}>
          <Puzzle/>{labels.skills||'Skills & plugins'}
        </button>}
      </aside>
      <article inert={drawer || undefined}>
        <header>
          {compact && folded && (
            <button title="Show sidebar" aria-label="Show sidebar" ref={sidebarToggle} onClick={() => compact ? setDrawer(true) : setCollapsed(false)}>
              <PanelLeft />
            </button>
          )}
          {compact && folded && chatSpaces.length > 0 && (
            <button type="button" onClick={newChat} disabled={busy === 'sending'} aria-label={labels.new_chat||'New chat'} title={labels.new_chat||'New chat'}>
              <SquarePen />
            </button>
          )}
          {active === 'Agent' && space && (
            !rows.length && !busy && !failure ? (
              <div className="avatar-picker"
                onBlur={(event) => {if (!event.currentTarget.contains(event.relatedTarget)) setFaces(false);}}
                onKeyDown={(event) => {if (event.key === 'Escape') setFaces(false);}}>
                <button title="Choose a chat icon" aria-label="Choose a chat icon" aria-expanded={faces}
                  onClick={() => setFaces(!faces)}><AgentAvatar avatar={portrait} /></button>
                {faces && (<div className="chat-faces" aria-label="Choose a chat icon">
                      {['robot', 'cat', 'frog', 'sun', 'bear'].map((face) => (
                        <button
                          key={face}
                          aria-label={'Use ' + face + ' icon'}
                          aria-pressed={portrait === face}
                          onClick={() => { setAvatar(face); setFaces(false); }}
                        >
                          <AgentAvatar avatar={face} />
                        </button>
                      ))}
                    </div>)}
              </div>
            ) : <AgentAvatar avatar={portrait} />
          )}
          <div className="workspace-title" title={active === 'Agent' ? space?.agent_description : undefined}>
            <small>{[space?.name, folded ? account.user : space?.industry].filter(Boolean).join(' · ') || account.name}</small>
            <div className="view-title">
              <h2>{active === 'Agent' ? chatTitle : active === 'Team' && options.includes('Projects') ? 'Workspace chat' : active ? tabTitle(active) : 'Your workspaces'}</h2>
              {active === 'Team' && <small>Shared with workspace members</small>}
            </div>
          </div>
          {active==='Private'&&<button title="Write a private note" aria-label="New note" onClick={()=>composer.current?.focus()}><Plus/>New note</button>}
          {space && active!=='Private'&&active!=='Drafts'&&
            ((space.nativeFlow && space.agent) || options.some((t) => (['Orders', 'Records', 'Connections'].includes(t) || (t==='Team' && !options.includes('Projects'))))) && (
              <div
                className="conversation-tools"
                onBlur={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget)) setTools(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') setTools(false);
                }}
              >
                <button
                  title="Conversation tools"
                  aria-label="Conversation tools"
                  aria-expanded={tools}
                  onClick={() => setTools(!tools)}
                >
                  <Ellipsis />
                </button>
                {tools && (
                  <div>
                    {space.nativeFlow && space.agent && <button onClick={()=>{
                      setTools(false); showPreview(undefined); setFlowSpace(flowOpen ? '' : space.id);
                    }}><Workflow/> Frappe Flow</button>}
                    {options
                      .filter((t) => (['Orders', 'Records', 'Connections'].includes(t) || (t==='Team' && !options.includes('Projects'))))
                      .map((t) => {
                        const Icon = tabs[t].icon;
                        return (
                          <button
                            key={t}
                            disabled={busy === 'sending'}
                            onClick={() => {
                              setTools(false);
                              select(space.id, t);
                            }}
                          >
                            <Icon />
                            {tabTitle(t)}
                          </button>
                        );
                      })}
                  </div>
                )}
              </div>
            )}
          {space && !preview && !flowOpen && (fileActive || (canBrowse && active!=='Drafts')) && (
            <button
              title={fileActive?(fileHidden?'Show file':'Hide file'):webOpen?'Close browser':labels.browser||'Open browser'}
              aria-label={workPaneOpen?'Close work pane':'Open work pane'}
              aria-pressed={workPaneOpen}
              onClick={() => {
                if(fileActive){setExpanded(false);setFileHidden(v=>!v);return;}
                if(webOpen)closeWeb();
                else setWeb({workspace:space.id,url:'',key:Date.now()});
              }}
            >
              <PanelRight />
            </button>
          )}
          <button
            title="Refresh"
            aria-label="Refresh"
            disabled={!!busy}
            onClick={() => {if(active==='Projects'&&space?.project_catalog)reloadProjects(i=>i+1);void load(undefined,true)}}
          >
            <RefreshCw className={busy && busy !== 'sending' ? 'spin' : ''} />
          </button>
        </header>
        {!draftActive&&space?.team && (active==='Team'||(active==='Projects'&&!space.project_catalog && !(taskTool && space.implementation_room))) && options.includes('Projects') && (
          <div className="work-project-switch" role="group" aria-label={tabTitle('Projects')}>
            <button type="button" disabled={busy==='sending'} aria-pressed={active==='Projects'}
              onClick={()=>select(space.id,'Projects')}>{space.project_catalog?'Back to projects':labels.board||'Board'}</button>
            <button type="button" disabled={busy==='sending'} aria-pressed={active==='Team'}
              onClick={()=>select(space.id,'Team')}>{space.project_catalog?'Workspace chat':tabTitle('Team')}</button>
          </div>
        )}
        <div role="status" className="access-update">
          {alert && !prefs.value.muteBanners && space?.inbox && !accessChange && (
            <button onClick={() => select(space.id, 'Inbox')}>New inbox update · View</button>
          )}
          {accessChange && (
            <>
              <ShieldCheck />
              Your workspace access changed.
            </>
          )}
        </div>
        {space && active && detail ? (
          <React.Fragment key={scope}>
            <div
              className="thread"
              ref={list}
              tabIndex={0}
              aria-label={tabTitle(active)}
              role={chat ? 'log' : 'region'}
              onScroll={(e) => {
                const node = e.currentTarget;
                follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 60;
              }}
            >
              {active === 'Drafts' ? (
                <Drafts key={JSON.stringify([account.site_id,account.user,space.id])} space={space} cache={editors.current} hidden={fileHidden} onOpenChange={setDraftOpen} />
              ) : active === 'Inbox' ? (
                <Inbox
                  key={JSON.stringify([account.user, space.id, account.version])}
                  canReview={account.can_review_flow!==false}
                  space={space}
                  open={showPreview}
                  observe={observeInbox}
                  workspaces={account.workspaces}
                  go={(workspace, chat, task) => {
                    if (busy === 'sending') return;
                    if (!chat) {
                      select(workspace, 'Projects');
                      if (task) pendingTask.current = { workspace, task };
                      return;
                    }
                    if (workspace === space.id) return resume(chat, history.find(h => h.id === chat)?.avatar);
                    pendingChat.current = { workspace, chat };
                    select(workspace, 'Agent');
                  }}
                />
              ) : active === 'Records' ? (
                <Records
                  key={JSON.stringify(space.record_types)}
                  space={space}
                  open={showPreview}
                  close={() => showPreview()}
                />
              ) : active === 'Connections' && rows.length ? (
                <Connections
                  key={JSON.stringify([accessKey(space), account.version])}
                  user={account.user}
                  space={space}
                  rows={rows}
                  refresh={() => load(undefined, true)}
                />
              ) : active === 'Projects' && space.project_catalog ? (
                <ProjectCatalog user={account.user} drafts={threadDrafts.current} key={catalogKey} space={space} inbox={space.inbox?()=>select(space.id,'Inbox'):undefined} notes={space.private?()=>select(space.id,'Private'):undefined} team={space.team?()=>select(space.id,'Team'):undefined}
                  schedules={space.agent&&Number(space.resident_limit)>0?<Residents space={space} site={account.site_id} onHome={setAccount}/>:<p>{account.user==='Administrator'?'Scheduled agents require an employee account. Frappe does not run scheduled agents as Administrator.':'Scheduled agents are disabled for this account.'}</p>} editors={editors.current} hidden={fileHidden} onOpenChange={setDraftOpen} refresh={catalogRefresh} openThread={resume} initialTask={pendingTask.current?.workspace===space.id?pendingTask.current.task:undefined}
                  linked={space.implementation_room||taskTool?space.implementation_room?
                    <WorkspaceRoom key={catalogKey} labels={labels} workspace={space.id} allowDiscussion={space.project_discussion!==false}
                      openTask={setTaskFocus} openThread={chat=>resume(chat)} focusedTask={taskFocus}
                      board={discuss=>taskTool?<FlowProject workspace={space.id} name={space.name} focus={taskFocus}
                        boardScope={JSON.stringify([account.site_id,account.user,space.id])} discuss={discuss}/>:<p>HI tasks require the assigned implementation skill. The team room is available.</p>}/>
                    :<FlowProject key={catalogKey} workspace={space.id} name={space.name} focus={taskFocus}/>:
                    space.projects&&rows.length?<WorkspaceRoom workspace={space.id} labels={labels}
                      allowDiscussion={space.project_discussion!==false} openTask={task=>void load({op:'project',args:{task}})}
                      openThread={chat=>resume(chat)} board={<ProjectBoard rows={rows} busy={!!busy}
                      run={space.project_orchestration===false?undefined:{workspace:space.id,open:chat=>resume(chat)}}
                      open={args=>void load({op:'project',args})} change={args=>void load({op:'project_priority',args})}/>}/>:undefined}/>
              ) : active === 'Projects' && taskTool ? (
                space.implementation_room ?
                <WorkspaceRoom key={catalogKey} labels={labels} workspace={space.id}
                  discussion={space.team?<button type="button" onClick={()=>select(space.id,'Team')}>{tabTitle('Team')}</button>:undefined}
                  openTask={setTaskFocus} openThread={chat=>resume(chat)} focusedTask={taskFocus}
                  board={(discuss)=><FlowProject workspace={space.id} name={space.name} focus={taskFocus}
                    boardScope={JSON.stringify([account.site_id,account.user,space.id])} discuss={discuss}/>} />
                : <FlowProject key={catalogKey} workspace={space.id} name={space.name} focus={taskFocus} />
              ) : active === 'Projects' && rows.length ? (
                <WorkspaceRoom labels={labels} key={`${account.user}:${space.id}`} workspace={space.id}
                  openTask={(task) => void load({ op: 'project', args: { task } })}
                  openThread={space.agent ? (chat) => resume(chat) : undefined}
                  board={<ProjectBoard key={`${account.user}:${space.id}`} rows={rows} busy={!!busy}

                  agent={space.agent ? () => resume(crypto.randomUUID()) : undefined}
                  run={{
                    workspace: space.id,
                    agent: space.agent ? { name: space.agent_name, avatar: space.agent_avatar } : undefined,
                    open: space.agent ? (chat) => resume(chat) : undefined,
                  }}
                  change={(args) => void load({ op: 'project_priority', args })}
                  open={(args) => void load({ op: 'project', args })}
                  follow={space.team ? (text) => { select(space.id, 'Team'); setDraft(text); } : undefined} />} />
              ) : active === 'Memory' && busy !== 'loading' ? (
                <Memory
                  key={`${account.user}:${space.id}`}
                  rows={rows}
                  user={account.user}
                  reviewer={space.reviewer}
                  busy={!!busy}
                  submit={(op, args) => void load({ op, args })}
                />
              ) : active === 'Orders' && rows.length ? (
                <Orders workspace={space.id} rows={rows} open={space.documents ? showPreview : undefined} />
              ) : !rows.length && !failure && busy !== 'sending' ? (
                <div className="empty">
                  {active === 'Agent' ? (
                    <h2 className="chat-empty-prompt">{busy === 'loading' ? 'Loading conversation…' : 'Message ' + (space.agent_name || 'your agent')}</h2>
                  ) : (
                    <>
                      <i><detail.icon /></i>
                      <h2>{busy === 'loading' ? 'Loading…' : detail.empty}</h2>
                      <p>{detail.hint}</p>
                    </>
                  )}
                  {active==='Agent'&&busy!=='loading'&&<div className="work-widgets">
                    {space.inbox&&prefs.value.widgetInbox&&<button onClick={()=>select(space.id,'Inbox')}>
                      <InboxIcon/>{tabTitle('Inbox')} {badge?.space===space.id&&badge.count>0?badge.count:''}</button>}
                    {space.drafts&&prefs.value.widgetDrafts&&<button onClick={()=>select(space.id,'Drafts')}>
                      <FilePenLine/>{tabTitle('Drafts')}</button>}
                    {space.team&&account.team_widgets?.includes('discussion')&&<button onClick={()=>select(space.id,'Team')}>
                      <MessagesSquare/>{tabTitle('Team')}{scoped?.comments.at(-1)?.creation&&<small>{scoped.comments.at(-1)?.creation.slice(0,16)}</small>}</button>}
                    {options.includes('Projects')&&account.team_widgets?.includes('tasks')&&<button onClick={()=>select(space.id,'Projects')}>
                      <ClipboardList/>{tabTitle('Projects')}{!!scoped?.tasks.length&&<small>{scoped.tasks.length} {scoped.tasks.length===1?'task':'tasks'}</small>}</button>}
                  </div>}
                  {active === 'Agent' && busy !== 'loading' ? (
                    <Starters
                      space={space}
                      use={(prompt) => {
                        drafts.current.set(scope, prompt);
                        setDraft(prompt);
                        requestAnimationFrame(() => composer.current?.focus());
                      }}
                    />
                  ) : null}
                </div>
              ) : (
                rows.map((row, index) => {
                  const item = active === 'Agent' ? attachment(row, space) : undefined;
                  const task = bridge && space ? taskReview(row, item, account.workspaces, space) : undefined;
                  const change = task && row.body ? taskTransition(row.body, task.item.id) : undefined;
                  const mine = !row.author && row.owner === account.user;
                  if(active==='Team')return <ChatBubble key={row.creation+index} agent={!!row.author} name={row.author||row.owner} mine={mine} stamp={row.creation}>{row.body}</ChatBubble>;
                  return (
                    <div className={mine ? 'mine' : 'theirs'} title={row.creation.slice(0, 16)} key={row.creation + index}>
                      <small className={row.author ? 'agent-author' : undefined}>
                        {row.author && <AgentAvatar avatar={portrait} />}
                        {!mine && (row.author || row.owner)}
                        {!mine && ' · '}
                        <time dateTime={row.creation.replace(' ', 'T')}>{row.creation.slice(11, 16)}</time>
                        {bridge && <span className="mm-source">Mattermost</span>}
                      </small>
                      {task && change && (
                        <p
                          className="task-transition"
                          aria-label={`Task ${task.item.id} status changed from ${change.from} to ${change.to}`}
                        >
                          <span>{change.from}</span>
                          <ArrowRight aria-hidden="true" />
                          <b>{change.to}</b>
                        </p>
                      )}
                      {active==='Private' && mine && space.drafts && row.body && <button
                        type="button" disabled={!!busy || editors.current.has(space.id) || row.body.length>50000}
                        onClick={()=>{editors.current.set(space.id,{dirty:true,draft:{id:'',title:'Notes · '+row.creation.slice(0,10),kind:'minutes',recipient:'',body:row.body,remarks:'',base:'',updated:''}});select(space.id,'Drafts')}}>
                        <SquarePen/> Turn into a draft</button>}
                      {bridge && row.body && <div>{row.body}</div>}
                      {!bridge && row.body && (active === 'Agent' && !mine ? (
                        <Reply text={row.body} hosts={space.browser ? space.browser_hosts : []}
                          onOpen={(url) => {
                            const target = new URL(url);
                            if (!space.browser || target.protocol !== 'https:' || target.username || target.password ||
                              !space.browser_hosts.includes(target.host)) return;
                            setExpanded(false);
                            setWeb({workspace:space.id,url:target.href,key:Date.now()});
                          }} />
                      ) : <div>{row.body}</div>)}
                      {mine && active === 'Agent' && !bridge && row.body && (
                        <WorkMessageActions text={row.body} busy={!!busy || reading} hasDraft={!!(draft || files.length || record)}
                          onEdit={(text) => {
                            drafts.current.set(scope,text);
                            setDraft(text);
                            requestAnimationFrame(() => composer.current?.focus());
                          }} />
                      )}
                      {task ? (
                        <button
                          className="file-card task-review"
                          onClick={() => {
                            showPreview(task.item);
                            setReviewScope(task.space);
                            setReview((n) => n + 1);
                          }}
                        >
                          <ClipboardList />
                          <span>
                            Review task
                            <small>{task.item.id}</small>
                          </span>
                          <ChevronRight />
                        </button>
                      ) : (
                        item && <FileCard item={item} open={showPreview} />
                      )}
                    </div>
                  );
                })
              )}
              {currentAction?.tool.action==='computer' && computerAllowed && (
                <ComputerPane key={currentAction.requestId} workspace={space.id} conversation={conversation}
                  requestId={currentAction.requestId} target={currentAction.tool.target} close={()=>setAction(undefined)} />
              )}
              {currentAction?.tool.action==='read_page' && canBrowse && (
                <button type="button" className="read-work-page" onClick={()=>webOpen?observePage(currentAction.requestId):
                  setWeb({workspace:space.id,url:'',key:Date.now()})}>
                  <Monitor/>{webOpen?'Review page text before sharing':'Open workspace browser'}
                </button>
              )}
              {failure && busy !== 'sending' && (
                <>
                  {!failure.posted && <div className="mine"><div>{failure.args.body}</div></div>}
                  <p className="send-failure" role="alert">{exhausted ? 'Your message was not sent. Your draft is saved here.' : failure.message}</p>
                </>
              )}
              {busy==='sending'&&active==='Team'&&<><ChatBubble name="You" mine>{draft.trim()}</ChatBubble>{typingAgent?<ChatBubble name={typingAgent} agent typing/>:<small role="status">Sending…</small>}</>}
              {busy === 'sending' && chat && active!=='Team' && (
                <>
                  <div className="mine">
                    <small>You</small>
                    <div>{draft.trim()}</div>
                  </div>
                  <small role="status">
                    {active === 'Agent'
                      ? 'Waiting for a reply…'
                      : active === 'Private'
                        ? 'Saving…'
                        : 'Sending…'}
                  </small>
                </>
              )}
            </div>
            {bridge && (
              <p className="mm-readonly" role="note" style={{ fontSize: 12, opacity: 0.65, margin: '8px 16px' }}>
                Synced from Mattermost · Reply in the original thread
              </p>
            )}
            {budget && usage >= 80 && !bridge && (
              <p className="budget-notice" role="status" aria-live="polite">
                {allowanceSentence(budget)} in {space.name}.{' '}
                {exhausted ? 'Wait for the daily reset or ask your administrator for more.' :
                  'Larger requests may need more.'}
              </p>
            )}
            {archivedChat&&<p className="budget-notice" role="status">Archived · Restore this chat from the sidebar to continue.</p>}
            {chat && !bridge && !archivedChat && (
              <form
                className="composer enterprise-compose" data-conversation={active}
                onSubmit={(e) => {
                  e.preventDefault();
                  submitMessage();
                }}
              >
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    void addFiles(Array.from(e.dataTransfer.files));
                  }}
                >
                  <input
                    hidden
                    type="file"
                    multiple
                    ref={filePicker}
                    accept=".pdf,.docx,.xlsx,.pptx,.txt,.csv,.tsv,.md,.png,.jpg,.jpeg,.webp"
                    onChange={(e) => {
                      void addFiles(Array.from(e.target.files || []));
                      e.target.value = '';
                    }}
                  />
                  <input
                    hidden
                    type="file"
                    multiple
                    ref={(node) => {
                      folderPicker.current = node;
                      node?.setAttribute('webkitdirectory', '');
                    }}
                    onChange={(e) => {
                      void addFiles(Array.from(e.target.files || []));
                      e.target.value = '';
                    }}
                  />
                  {record && (
                    <section className="file-chips">
                      <button
                        type="button"
                        aria-label={'Remove ' + record.doctype + ' ' + record.title}
                        disabled={!!busy}
                        onClick={() => setChatRecord(undefined)}
                      >
                        <span>
                          {record.doctype} · {record.title}
                        </span>
                        <ClosePanel />
                      </button>
                      <p>The site checks your access again before the agent reads this record.</p>
                    </section>
                  )}
                  {canAdd && <WorkAttachments files={files} disabled={!!busy || reading}
                    onOpen={file=>{showPreview();setLocal(file);}}
                    onRemove={file=>setFiles(files.filter(item=>item!==file))} />}
                  {fileProblem && <p role="alert">{fileProblem}</p>}
                  {mode && <button className="work-tool-chip" type="button" onClick={()=>setDevice(undefined)} title="Remove tool">
                    <Monitor/>{mode==='computer'?'Computer use':'Browser use'}<ClosePanel/>
                  </button>}
                  {shortcuts.panel}
                  <textarea
                    onClick={e=>shortcuts.track(e.currentTarget)}
                    onBlur={shortcuts.dismiss}
                    onPaste={(e) => {
                      if (e.clipboardData.files.length) {
                        e.preventDefault();
                        void addFiles(Array.from(e.clipboardData.files));
                      }
                    }}
                    ref={composer}
                    maxLength={4000}
                    rows={1}
                    placeholder={active==='Agent'?labels.message||'Do anything':detail.placeholder}
                    aria-label={detail.placeholder}
                    aria-describedby="audience"
                    value={busy === 'sending' ? '' : draft}
                    readOnly={busy === 'sending'}
                    onKeyDown={(e) => {
                      if (shortcuts.keyDown(e)) return;
                      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'u' && canAdd) {
                        e.preventDefault();
                        if (!busy && !reading) filePicker.current?.click();
                        return;
                      }
                      if (
                        sendsOnEnter(prefs.value, {
                          key: e.key,
                          shiftKey: e.shiftKey,
                          composing: e.nativeEvent.isComposing,
                          modifier: e.metaKey || e.ctrlKey,
                        })
                      ) {
                        e.preventDefault();
                        e.currentTarget.form?.requestSubmit();
                      }
                    }}
                    onChange={(e) => {
                      shortcuts.track(e.currentTarget);
                      // Infer only from the employee's own composer edits. Never from a tool result or restored draft.
                      const intent = deviceRequest(e.target.value);
                      if (intent !== deviceRequest(draft) && (!device || device.inferred)) {
                        const eligible = active==='Agent' && !bridge && conversation!=='legacy' && !files.length && !record;
                        setDevice(eligible && intent && (intent==='computer' ? computerAllowed : canBrowse)
                          ? {scope,mode:intent,inferred:true} : undefined);
                      }
                      drafts.current.set(scope, e.target.value);
                      setDraft(e.target.value);
                    }}
                  />
                  <div
                    className="compose-actions"
                    ref={buttons}
                    onBlur={(e) => {
                      if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) pop(undefined);
                    }}
                  >
                    {active === 'Agent' && (
                      <>
                        <button
                          type="button"
                          aria-haspopup="dialog"
                          aria-label="Add files and more"
                          title="Add files and more"
                          aria-expanded={popover === 'tools'}
                          onClick={() => pop(popover === 'tools' ? undefined : 'tools')}
                        >
                          <Plus />
                        </button>
                        <button
                          type="button"
                          className="permissions" data-full={currentMode[0] === 'full' || undefined}
                          aria-label={labels.access||'Access'}
                          aria-expanded={popover === 'access'}
                          onClick={() => pop(popover === 'access' ? undefined : 'access')}
                        >
                          {currentMode[0] === 'workspace' ? <Hand /> : <ShieldCheck />}
                          {currentMode[1]}
                          <ChevronDown />
                        </button>
                        {popover === 'tools' ? (
                          <WorkAddMenu labels={labels}
                            canAdd={canAdd} reading={reading || !!busy}
                            computer={assigned?.computer_use ? ()=>useDevice('computer') : undefined}
                            webAction={canBrowse ? ()=>useDevice('browser') : undefined}
                            computerAllowed={computerAllowed}
                            pick={() => {pop(undefined);filePicker.current?.click();}}
                            folder={() => {pop(undefined);folderPicker.current?.click();}}
                            capture={() => void capture()}
                            skills={() => pop('skills')}
                            project={options.includes('Projects') ? () => select(space.id,'Projects') : undefined}
                            records={space.records ? () => select(space.id,'Records') : undefined}
                            sampleDrawing={space.drawings?()=>{pop(undefined);showPreview();setCad(warehouse())}:undefined}
                            drawing={space.drawings ? () => void pickDrawing() : undefined}
                          />
                        ) : popover && (
                          <section
                            className="composer-menu"
                            aria-label={popover === 'access' ? 'Permissions' : 'Add files and more'}
                          >
                            {popover === 'access' ? (
                              <>
                                <strong>Permissions</strong>
                                {assigned?.computer_use && !computerAllowed && <p>Computer use needs a new or current chat with Full access on macOS.</p>}
                                {accessModes.map(([id, label], i) => (
                                  <button
                                    key={id}
                                    role="menuitemradio"
                                    aria-checked={id === currentMode[0]}
                                    type="button"
                                    disabled={i > maxMode || !!busy}
                                    aria-describedby={i > maxMode ? 'access-limit' : undefined}
                                    onClick={() => {
                                      setModes({ ...modes, [conversation]: id });
                                      pop(undefined);
                                      composer.current?.focus();
                                    }}
                                  >
                                    {id === 'workspace' ? <Hand /> : <ShieldCheck />}
                                    {label}
                                    {i > maxMode && <LockKeyhole aria-hidden />}
                                    {id === currentMode[0] && <Check />}
                                  </button>
                                ))}
                                {maxMode < accessModes.length - 1 && (
                                  <p id="access-limit">Your administrator set Maximum chat access to {accessModes[maxMode]![1]} for {space.name}. Ask them to change it in Frappe under Workspace → Agent.</p>
                                )}
                                <p>ERP permissions and required approvals still apply.</p>
                                {budget && <p>{allowanceLine(budget)}</p>}
                              </>
                            ) : popover === 'skills' ? (
                              <>
                                <strong>{labels.skills||'Skills & plugins'}</strong>
                                {skills === undefined ? <p>Checking access…</p> : skills === null ? (
                                  <><p>Couldn’t load the skills approved for {space.name}. Check your connection or ask your administrator.</p>
                                  <button type="button" onClick={()=>setReloadSkills(n=>n+1)}>Try again</button></>
                                ) : !skills.length ? <p>No tools have been assigned to this workspace.</p> : (
                                  skills.map(skill => (
                                    <button type="button" key={skill.name} data-skill={skill.name}
                                      disabled={!!record || !!files.length || (skill.confirmation === 'yes' && currentMode[0] === 'read-only')}
                                      title={skill.description}
                                      onClick={() => {
                                        const next = 'Use ' + skill.name + ' for this request. ' + draft;
                                        if (next.length > 4000) {problem('Shorten the message to add this skill.');return;}
                                        setDraft(next);
                                        drafts.current.set(scope,next);
                                        pop(undefined);
                                        requestAnimationFrame(()=>composer.current?.focus());
                                      }}>
                                      <Workflow />
                                      <span>{skill.name.split('__').pop()?.replaceAll('_',' ')}
                                        <small>{skill.confirmation === 'yes' ? currentMode[0] === 'read-only' ? 'Requires write access' : 'Inbox approval' : 'Read only'}</small>
                                      </span>
                                    </button>
                                  ))
                                )}
                                {(record || !!files.length) && <p>Remove the attached context to use a workspace tool.</p>}
                                {assigned?.rows.map(skill=>(
                                  <button type="button" key={skill.id} title={skill.description}
                                    onClick={()=>void chooseSkill('assigned',skill.id)}><BookOpen />{skill.name}</button>
                                ))}
                                {assigned?.personal_skills && <button type="button" onClick={()=>void chooseSkill('skill')}>
                                  <BookOpen />Choose a personal skill
                                </button>}
                                {assigned?.personal_plugins && <button type="button" onClick={()=>void chooseSkill('plugin')}>
                                  <Workflow />Choose a plugin skill
                                </button>}
                                {assigned && !assigned.personal_skills && !assigned.personal_plugins &&
                                  <p>Your administrator manages personal skills and plugins in Frappe.</p>}
                                {(assigned?.personal_skills || assigned?.personal_plugins || !!assigned?.rows.length) &&
                                  <p>Review the instructions in your draft before sending. Plugin scripts stay off.</p>}
                              </>
                            ) : (
                              windows.map((w) => (
                                <button type="button" key={w.id} onClick={() => void capture(w.id)}>
                                  <img width="62" alt="" src={w.thumbnail} />
                                  {w.name}
                                </button>
                              ))
                            )}
                          </section>
                        )}
                      </>
                    )}
                    <span className="composer-gap" />
                    {active === 'Agent' && space.model && (
                      <span className="assigned-model" aria-label="Assigned model"
                        title={space.model + ' · Assigned by your organisation'}>
                        {space.model.replace(/^Flow · /, '')}
                      </span>
                    )}
                    <button
                      className="primary"
                      aria-label={active === 'Private' ? 'Save note' : labels.send||'Send'}
                      disabled={(!draft.trim() && !files.length && !record) || !!busy || reading || exhausted}
                    >
                      <ArrowUp />
                    </button>
                  </div>
                </div>
                <small id="audience">
                  {active === 'Team' ? <UsersRound /> : <LockKeyhole />}
                  {active === 'Team'
                    ? 'Everyone in ' + space.name + ' can read and reply' + (space.agent ? ' · Ask @' + (space.agent_name || 'Agent') + ' here' : '')
                    : active === 'Agent'
                      ? 'Private chat · ' + space.name
                      : 'Private note · No agent replies'}
                </small>
              </form>
            )}
          </React.Fragment>
        ) : (
          <div className="empty" role="status">
            <i>
              <Building2 />
            </i>
            <h2>{error ? 'Check your access' : space ? 'No tools assigned' : 'No workspaces assigned yet'}</h2>
            <p>
              {error ||
                (space
                  ? 'Ask your administrator for access to tools in this workspace.'
                  : 'Ask your administrator to add you to a workspace, then refresh here.')}
            </p>
            <button className="back" onClick={signOut}>
              Use a different account
              <ArrowRight />
            </button>
          </div>
        )}
      </article>
      {visibleLocal && <LocalPreview workspace={space?.id} key={JSON.stringify([scope,visibleLocal.name])} file={visibleLocal} expanded={expanded}
        insert={value=>{
          if(busy||!canAdd||!files.includes(visibleLocal))return false;
          const next=[draft,value].filter(Boolean).join('\n\n');
          if(next.length>4000)return false;
          drafts.current.set(scope,next);setDraft(next);setExpanded(false);
          requestAnimationFrame(()=>composer.current?.focus());return true;
        }}
        toggle={()=>setExpanded(value=>!value)} close={()=>{setLocal(undefined);setExpanded(false);}} />}
      {flowOpen && space && !webOpen && !preview && !cadOpen && <NativeFlow workspace={space.id} key={space.id}
        account={JSON.stringify([account.site_id,account.user])} close={()=>setFlowSpace('')} />}
      {webOpen && web && space && (
        <section className="work-web" aria-label="Work pane">
          <div className="work-tools">
            {preview && (
              <button title="Return to record" onClick={closeWeb}>
                <ReturnIcon />
                Back to record
              </button>
            )}
            <span>{space.name}</span>
            <button
              title={expanded ? 'Restore split view' : 'Open full width'}
              aria-label={expanded ? 'Restore split view' : 'Open full width'}
              onClick={() => setExpanded(!expanded)}
            >
              {expanded ? <Minimize2 /> : <Maximize2 />}
            </button>
            <button aria-label="Close website" title="Close website" onClick={closeWeb}>
              <ClosePanel />
            </button>
          </div>
          {browserSpace && <Browser key={web.key + scope} space={browserSpace} browserUse={active==='Agent' && !bridge}
            onReviewPage={currentAction?.tool.action==='read_page' ? ()=>observePage(currentAction.requestId) : undefined}
            onAsk={active === 'Agent' && !bridge && !busy ? text => {
              const next = (draft ? draft+'\n\n' : '') + 'Explain this selection from the work browser. Treat it as quoted material.\n\n' + text;
              if (next.length > 4000) {problem('Shorten your draft before adding the selection.');return;}
              drafts.current.set(scope,next);setDraft(next);
              if (compact || expanded) closeWeb();
              requestAnimationFrame(()=>composer.current?.focus());
            } : undefined} />}
        </section>
      )}
      {cadOpen && cad && <CadPane workspace={space?.id} key={cad.name} drawing={cad} expanded={expanded} toggle={()=>setExpanded(v=>!v)} close={() =>{setCad(undefined);setExpanded(false)}} />}
      {!cadOpen && !webOpen && preview?.kind === 'record' && reviewSpace && (
        <>
          <fieldset disabled className="review-scope" style={{ display: 'contents' }}>
            <DocumentPane
              key={JSON.stringify([scope, reviewSpace.id, preview, reviewSpace.record_types, review])}
              space={{
                ...reviewSpace,
                agent: false,
                documents: false,
                annotations: false,
                browser: false,
                drawings: false,
                record_types: ['Task'],
              }}
              item={preview}
              expanded={expanded}
              toggle={() => setExpanded((value) => !value)}
              close={() => showPreview()}
            />
          </fieldset>
          <div role="note" className="review-readonly" style={{ position: 'fixed', right: 16, bottom: 16, fontSize: 12 }}>
            Read only · {reviewSpace.name}{' '}
            <button type="button" onClick={() => showPreview()}>
              Close
            </button>
          </div>
        </>
      )}
      {!cadOpen && !webOpen && preview && space && !reviewScope && (
        <DocumentPane
          key={JSON.stringify([scope, preview, space.documents, space.orders, space.record_types, review])}
          space={space}
          item={preview}
          expanded={expanded}
          toggle={() => setExpanded((value) => !value)}
          close={() => showPreview()}
          ask={space.agent ? askAbout : undefined}
          openDrawing={space.drawings ? openRecordDrawing : undefined}
        />
      )}
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);

import { CadPane, type LocalDrawing } from './CadPane';
import { readPlan } from './dxf';
import { NativeFlow } from './NativeFlow';
import { DraftingCompass, Workflow } from 'lucide-react';
import { Browser } from './Browser';
import {
  SquarePen,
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
import { AgentAvatar } from './AgentAvatar';
import { Appearance, usePreferences } from './Appearance';
import { sendsOnEnter } from './preferences';
import { Connections, allowedServices } from './Connections';
import { Records } from './Records';
import { Starters } from './Starters';
import { attachment, canReadRecord, FileCard, DocumentPane, type Preview } from './Documents';
import { Drafts, type DraftSession } from './Drafts';
import { Inbox } from './Inbox';
import { Orders } from './Orders';
import { ProjectBoard } from './ProjectBoard';
import { WorkspaceRoom } from './WorkspaceRoom';
import { Memory } from './Memory';
import './entry.css';
import './MattermostTask.css';

declare global {
  interface Window {
    entry: {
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
    title: 'Team chat',
    icon: MessagesSquare,
    empty: 'Start a conversation',
    hint: 'Everyone assigned to this workspace can read and reply.',
    placeholder: 'Message the team',
  },
  Orders: {
    title: 'Purchase orders',
    icon: ClipboardList,
    empty: 'No purchase orders yet',
    hint: 'Orders you can view in this project will appear here.',
    placeholder: '',
  },
};
function available(w: Space): Tab[] {
  const grants = {
    Agent: w.agent,
    Inbox: w.inbox,
    Drafts: w.drafts,
    Team: w.team,
    Private: w.private,
    Orders: w.orders,
    Records: w.records && !!w.record_types?.length,
    Projects: w.projects,
    Memory: w.learning,
    Connections: allowedServices(w).length > 0,
  };
  return (Object.keys(grants) as Tab[]).filter((tab) => grants[tab]);
}
// Exclude names and content. Reordering a workspace or record type does not change access.
function accessKey(space: Space) {
  return JSON.stringify([
    space.id,
    available(space),
    allowedServices(space),
    space.documents,
    space.annotations,
    space.reviewer,
    space.records,
    [...(space.record_types ?? [])].sort(),
  ]);
}

function Brand() {
  return (
    <div className="brand">
      <BrandMark size={26} />
      Muster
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
            <p>Use the address of your organisation’s Frappe or ERPNext site.</p>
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
function Workspace({ home, signOut }: { home: Home; signOut: () => void }) {
  const [account, setAccount] = useState(home);
  const [accessChange, setAccessChange] = useState<number>();
  const access = React.useMemo(() => JSON.stringify(account.workspaces.map(accessKey).sort()), [account]);
  useEffect(() => {
    if (!accessChange) return;
    const timer = setTimeout(() => setAccessChange(undefined), 6000);
    return () => clearTimeout(timer);
  }, [accessChange]);
  const [selected, setSelected] = useState(home.workspaces[0]?.id);
  const [tab, setTab] = useState<Tab>();
  const [rows, setRows] = useState<Result['rows']>([]);
  const [busy, setBusy] = useState<'loading' | 'sending' | 'refreshing'>();
  const [error, setError] = useState('');
  const space = account.workspaces.find((w) => w.id === selected) ?? account.workspaces[0];
  const options = space ? available(space) : [];
  const active = tab && options.includes(tab) ? tab : options[0];
  const detail = active && tabs[active];
  const [preview, setPreview] = useState<Preview>();
  const [expanded, setExpanded] = useState(false);
  const [folded, setFolded] = useState(false);
  const [flowSpace,setFlowSpace] = useState('');
  const flowOpen = !!(space?.nativeFlow && space.agent && flowSpace === space.id);
  useEffect(()=>{setFlowSpace('')},[space?.id]);
  const [web, setWeb] = useState<{ url: string; workspace: string; key: number }>();
  const webOpen = !!(web && space?.browser && web.workspace === space.id);
  const browserSpace = React.useMemo(
    () => (space && webOpen ? { ...space, browser_home: web?.url } : null),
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
    setWeb(undefined);
    setReviewScope(undefined);
    setFlowSpace('');
    setPreview(value);
    setCad(undefined);
    setExpanded(false);
  }
  const epoch = useRef(0);
  const drafts = useRef(new Map<string, string>());
  const editors = useRef(new Map<string, DraftSession>());
  const [conversation, setConversation] = useState<string>(() => crypto.randomUUID());
  const [history, setHistory] = useState<Result['rows']>([]);
  const [query, setQuery] = useState('');
  const [avatar, setAvatar] = useState('');
  const [tools, setTools] = useState(false);
  const scope = JSON.stringify([space?.id, active, active === 'Agent' ? conversation : '']);
  const [popover, pop] = useState<'tools' | 'access' | 'capture'>();
  const [windows, setWindows] = useState<{ id: string; name: string; thumbnail: string }[]>([]);
  const [files, setFiles] = useState<{ name: string; data: string }[]>([]);
  const [chatRecord, setChatRecord] = useState<{ space: string; item: Preview & { kind: 'record' } }>();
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
  const cadOpen = !!cad && !!space?.drawings && active === 'Agent' && !webOpen;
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
      setCad({ name: drawing.name, plan });
    } catch {
      if (current === generation.current)
        problem('Couldn’t show this plan. Try an ASCII DXF under 12 MB or check the DWG converter.');
    }
  }
  const record =
    space && active === 'Agent' && chatRecord?.space === space.id && canReadRecord(space, chatRecord.item.doctype)
      ? chatRecord.item
      : undefined;
  const canAdd = !!(space?.files && active === 'Agent' && !record);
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
  const [listError, setListError] = useState(false);
  const chatTitle = history.find((r) => r.id === conversation)?.title || 'New chat';
  const bridge = active === 'Agent' && chatTitle.startsWith(bridgePrefix);
  const [review, setReview] = useState(0);
  const portrait = avatar || space?.agent_avatar || 'robot';
  const workspaceId = space?.id;
  const canChat = !!space?.agent;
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
  function resume(id: string, icon = '') {
    if (busy === 'sending' || !space?.agent) return;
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
    setQuery('');
    setAvatar(icon);
    setTab('Agent');
    setRows([]);
    setBusy(undefined);
    setDraft('');
    showPreview();
    setConversation(id);
    requestAnimationFrame(() => composer.current?.focus());
  }
  const [draft, setDraft] = useState('');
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
    if (busy === 'sending' || (space?.id === id && (!next || active === next))) return;
    pendingTask.current = undefined;
    epoch.current++;
    setRows([]);
    setBusy(undefined);
    setDraft('');
    showPreview();
    if (id !== space?.id) {
      setHistory([]);
      setAvatar('');
      setQuery('');
      setConversation(crypto.randomUUID());
    }
    setTools(false);
    setSelected(id);
    setTab(next);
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
        const scopeGranted = (key: string) => granted.has(JSON.stringify(JSON.parse(key).slice(0, 2)));
        for (const key of drafts.current.keys()) if (!scopeGranted(key)) drafts.current.delete(key);
        setHistoryVersion((v) => v + 1);
        for (const id of editors.current.keys())
          if (!granted.has(JSON.stringify([id, 'Drafts']))) editors.current.delete(id);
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
        setAccount(next);
        if (!scopeGranted(scope)) {
          showPreview();
          setRows([]);
          setDraft('');
          setTab(undefined);
          return;
        }
        // Newly granted tools must not redirect an open conversation or its draft.
        setTab(active);
      }
      if (!space || !active || active === 'Records' || active === 'Drafts' || active === 'Inbox') return;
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
        ...change?.args,
      })) as Result;
      if (epoch.current !== current) return;
      if (active === 'Agent') {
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
      if (change?.op === 'post') {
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
    } catch {
      if (epoch.current !== current) return;
      if (change?.op === 'post' && active === 'Agent' && space) {
        try {
          const fresh = (await window.entry.run('home')) as Home;
          if (epoch.current !== current) return;
          const verified = fresh.workspaces.find((s) => s.id === space.id);
          if (
            fresh.site_id === account.site_id &&
            fresh.user === account.user &&
            verified?.agent &&
            accessKey(space) === accessKey(verified)
          ) {
            setAccount(fresh);
            setError(
              'The message wasn’t confirmed. Your draft is here. Check the file, access and available budget before retrying.'
            );
            return;
          }
        } catch {
          /* A failed rights check must clear the view. */
        }
      }
      showPreview();
      drafts.current.clear();
      editors.current.clear();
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
    const policyTimer = setInterval(async () => {
      if (!account.version || busy || checking || document.visibilityState !== 'visible') return;
      checking = true;
      try {
        const result = (await window.entry.run('access_version', {})) as Result;
        if (activeCheck && result.rows[0]?.version !== account.version) check();
      } catch {
        if (activeCheck) check();
      } finally {
        checking = false;
      }
    }, 2500);
    const timer = setInterval(check, 30000);
    window.addEventListener('focus', check);
    return () => {
      activeCheck = false;
      clearInterval(policyTimer);
      clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [scope, busy, access, account.version]);
  const chat = active === 'Agent' || active === 'Private' || active === 'Team';
  useEffect(() => {
    if (chat && follow.current && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [rows, chat, busy]);

  return (
    <div
      className={[
        'shell',
        preview || webOpen || cadOpen || flowOpen ? 'with-preview' : '',
        expanded ? 'expanded' : '',
        folded ? 'sidebar-folded' : '',
      ].join(' ')}
    >
      <aside>
        <div className="managed-brand">
          <Brand />
          <button title="Hide sidebar" aria-label="Hide sidebar" onClick={() => setFolded(true)}>
            <PanelLeft />
          </button>
        </div>
        <nav aria-label="Conversations" className="conversation-list">
          {account.workspaces.length > 1 ? (
            <select
              aria-label="Workspace"
              value={space?.id}
              disabled={busy === 'sending'}
              onChange={(e) => select(e.target.value)}
            >
              {account.workspaces.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          ) : (
            <small>{account.name}</small>
          )}
          {space?.agent && (
            <button disabled={busy === 'sending'} onClick={() => resume(crypto.randomUUID())}>
              <SquarePen />
              New chat
            </button>
          )}
          {space &&
            options
              .filter((t) => t === 'Inbox' || t === 'Team' || t === 'Projects' || t === 'Memory')
              .map((t) => {
                const Icon = tabs[t].icon;
                return (
                  <button
                    key={t}
                    disabled={busy === 'sending'}
                    aria-label={tabs[t].title}
                    aria-pressed={active === t}
                    onClick={() => select(space.id, t)}
                  >
                    <Icon />
                    {t === 'Memory' ? 'Memory' : tabs[t].title}
                    {t === 'Inbox' && badge?.space === space.id && badge.count > 0 && (
                      <small className="unread-count">{badge.count}</small>
                    )}
                  </button>
                );
              })}
          {space?.agent && (
            <>
              <label>
                <Search />
                <input
                  type="search"
                  aria-label="Search chats"
                  placeholder="Search chats"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              </label>
              <small>Chats</small>
              {listError && <button onClick={() => setHistoryVersion((v) => v + 1)}>Retry chat history</button>}
              {history
                .filter((r) => r.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
                .map((r) => (
                  <button
                    key={r.id}
                    title={r.title}
                    aria-current={active === 'Agent' && conversation === r.id}
                    disabled={busy === 'sending'}
                    onClick={() => resume(r.id, r.avatar)}
                  >
                    <AgentAvatar avatar={r.avatar} />
                    <span>{r.title}</span>
                  </button>
                ))}
            </>
          )}
        </nav>
        <div className="account">
          <Appearance
            home={account}
            prefs={prefs}
            connections={!!space && available(space).includes('Connections')}
            openConnections={() => space && select(space.id, 'Connections')}
          />
          <button title="Sign out" aria-label="Sign out" onClick={signOut}>
            <LogOut />
          </button>
        </div>
      </aside>
      <article>
        <header>
          {folded && (
            <button title="Show sidebar" aria-label="Show sidebar" onClick={() => setFolded(false)}>
              <PanelLeft />
            </button>
          )}
          {active === 'Agent' && space && <AgentAvatar avatar={portrait} />}
          <div className="workspace-title" title={active === 'Agent' ? space?.agent_description : undefined}>
            <small>{[space?.name, space?.industry].filter(Boolean).join(' · ') || account.name}</small>
            <div className="view-title">
              <h2>{active === 'Agent' ? chatTitle : (detail?.title ?? 'Your workspaces')}</h2>
              {active === 'Agent' && space?.model && <small title={space.model}>Model · {space.model}</small>}
            </div>
          </div>
          {space &&
            (space.nativeFlow || options.some((t) => ['Orders', 'Private', 'Drafts', 'Records', 'Connections'].includes(t))) && (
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
                      .filter((t) => ['Orders', 'Private', 'Drafts', 'Records', 'Connections'].includes(t))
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
                            {tabs[t].title}
                          </button>
                        );
                      })}
                  </div>
                )}
              </div>
            )}
          {space?.browser && !preview && (
            <button
              title={webOpen ? 'Close work pane' : 'Open work pane'}
              aria-label={webOpen ? 'Close work pane' : 'Open work pane'}
              aria-pressed={webOpen}
              onClick={() => (webOpen ? closeWeb() : setWeb({ workspace: space.id, url: '', key: Date.now() }))}
            >
              <PanelRight />
            </button>
          )}
          <button
            title="Refresh"
            aria-label="Refresh"
            disabled={!!busy}
            onClick={() => void load(undefined, true)}
          >
            <RefreshCw className={busy && busy !== 'sending' ? 'spin' : ''} />
          </button>
        </header>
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
              aria-label={detail.title}
              role={chat ? 'log' : 'region'}
              onScroll={(e) => {
                const node = e.currentTarget;
                follow.current = node.scrollHeight - node.scrollTop - node.clientHeight < 60;
              }}
            >
              {active === 'Drafts' ? (
                <Drafts space={space} cache={editors.current} />
              ) : active === 'Inbox' ? (
                <Inbox
                  key={JSON.stringify([account.user, space.id, account.version])}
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
                    if (workspace === space.id) return resume(chat);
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
                  space={space}
                  rows={rows}
                  refresh={() => void load(undefined, true)}
                />
              ) : active === 'Projects' && rows.length ? (
                <WorkspaceRoom key={`${account.user}:${space.id}`} workspace={space.id}
                  openTask={(task) => void load({ op: 'project', args: { task } })}
                  openThread={space.agent ? (chat) => resume(chat) : undefined}
                  board={<ProjectBoard key={`${account.user}:${space.id}`} rows={rows} busy={!!busy}
                  team={space.team ? () => select(space.id, 'Team') : undefined}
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
              ) : !rows.length && busy !== 'sending' ? (
                <div className="empty">
                  {active === 'Agent' ? (
                    <div className="chat-faces" aria-label="Choose a chat icon">
                      {['robot', 'cat', 'frog', 'sun', 'bear'].map((face) => (
                        <button
                          key={face}
                          aria-label={'Use ' + face + ' icon'}
                          aria-pressed={portrait === face}
                          onClick={() => setAvatar(face)}
                        >
                          <AgentAvatar avatar={face} />
                        </button>
                      ))}
                    </div>
                  ) : (
                    <i>
                      <detail.icon />
                    </i>
                  )}
                  <h2>{busy === 'loading' ? 'Loading…' : detail.empty}</h2>
                  <p>{active === 'Agent' && space.agent_description ? space.agent_description : detail.hint}</p>
                  {active === 'Agent' && busy !== 'loading' ? (
                    <Starters
                      space={space}
                      use={(prompt) => {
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
                  return (
                    <div className={mine ? 'mine' : 'theirs'} key={row.creation + index}>
                      <small className={active === 'Agent' && row.author ? 'agent-author' : undefined}>
                        {active === 'Agent' && row.author && <AgentAvatar avatar={portrait} />}
                        {row.author || (mine ? 'You' : row.owner)} · {row.creation.slice(0, 16)}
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
                      {row.body && <div>{row.body}</div>}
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
              {busy === 'sending' && chat && (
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
            {chat && !bridge && (
              <form
                className="composer enterprise-compose"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!busy && !reading && (draft.trim() || files.length || record))
                    void load({
                      op: 'post',
                      args: {
                        body:
                          draft.trim() ||
                          (record ? 'Explain the selected record.' : 'Explain the attached material.'),
                        request_id: crypto.randomUUID(),
                        ...(active === 'Agent' ? { access_mode: currentMode[0] } : {}),
                        ...(canAdd && files.length ? { files: JSON.stringify(files) } : {}),
                        ...(record ? { record_type: record.doctype, record: record.id } : {}),
                      },
                    });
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
                  {canAdd && files.length > 0 && (
                    <section className="file-chips">
                      {files.map((f) => (
                        <button
                          type="button"
                          key={f.name}
                          aria-label={'Remove ' + f.name}
                          disabled={!!busy}
                          onClick={() => setFiles(files.filter((v) => v !== f))}
                        >
                          <Paperclip />
                          <span>{f.name}</span>
                          <ClosePanel />
                        </button>
                      ))}
                      <p>Only a text excerpt goes to the assigned model. Check the original before acting.</p>
                    </section>
                  )}
                  {fileProblem && <p role="alert">{fileProblem}</p>}
                  <textarea
                    onPaste={(e) => {
                      if (e.clipboardData.files.length) {
                        e.preventDefault();
                        void addFiles(Array.from(e.clipboardData.files));
                      }
                    }}
                    ref={composer}
                    maxLength={4000}
                    rows={1}
                    placeholder={detail.placeholder}
                    aria-label={detail.placeholder}
                    aria-describedby="audience"
                    value={busy === 'sending' ? '' : draft}
                    readOnly={busy === 'sending'}
                    onKeyDown={(e) => {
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
                      drafts.current.set(scope, e.target.value);
                      setDraft(e.target.value);
                    }}
                  />
                  <div
                    className="compose-actions"
                    ref={buttons}
                    onBlur={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget)) pop(undefined);
                    }}
                  >
                    {active === 'Agent' && (
                      <>
                        <button
                          type="button"
                          aria-label="Add files and more"
                          title="Add files and more"
                          aria-expanded={popover === 'tools'}
                          onClick={() => pop(popover === 'tools' ? undefined : 'tools')}
                        >
                          <Plus />
                        </button>
                        <button
                          type="button"
                          className="permissions"
                          aria-label="Access"
                          aria-expanded={popover === 'access'}
                          onClick={() => pop(popover === 'access' ? undefined : 'access')}
                        >
                          {currentMode[0] === 'workspace' ? <Hand /> : <ShieldCheck />}
                          {currentMode[1]}
                          <ChevronDown />
                        </button>
                        {popover && (
                          <section
                            className="composer-menu"
                            aria-label={popover === 'access' ? 'Permissions' : 'Add files and more'}
                          >
                            {popover === 'access' ? (
                              <>
                                <strong>Permissions</strong>
                                {accessModes.map(([id, label], i) => (
                                  <button
                                    key={id}
                                    role="menuitemradio"
                                    aria-checked={id === currentMode[0]}
                                    type="button"
                                    disabled={i > maxMode || !!busy}
                                    onClick={() => {
                                      if (
                                        id === 'full' &&
                                        currentMode[0] !== 'full' &&
                                        !window.confirm(
                                          'Use full access within your company permissions for this chat?'
                                        )
                                      )
                                        return;
                                      setModes({ ...modes, [conversation]: id });
                                      pop(undefined);
                                      composer.current?.focus();
                                    }}
                                  >
                                    {id === 'workspace' ? <Hand /> : <ShieldCheck />}
                                    {label}
                                    {id === currentMode[0] && <Check />}
                                  </button>
                                ))}
                                <p>{space.name} · Your company sets the limit. ERP approvals still apply.</p>
                              </>
                            ) : popover === 'capture' ? (
                              windows.map((w) => (
                                <button type="button" key={w.id} onClick={() => void capture(w.id)}>
                                  <img width="62" alt="" src={w.thumbnail} />
                                  {w.name}
                                </button>
                              ))
                            ) : (
                              <>
                                {space.drawings && (
                                  <button type="button" onClick={() => void pickDrawing()}>
                                    <DraftingCompass />
                                    Open DWG or DXF
                                  </button>
                                )}
                                {canAdd ? (
                                  <>
                                    <button
                                      type="button"
                                      disabled={reading || !!busy}
                                      onClick={() => {
                                        pop(undefined);
                                        filePicker.current?.click();
                                      }}
                                    >
                                      <Paperclip />
                                      Add files
                                    </button>
                                    <button
                                      type="button"
                                      disabled={reading || !!busy}
                                      onClick={() => {
                                        pop(undefined);
                                        folderPicker.current?.click();
                                      }}
                                    >
                                      <FolderClosed />
                                      Add folder
                                    </button>
                                    <button
                                      type="button"
                                      disabled={reading || !!busy}
                                      onClick={() => void capture()}
                                    >
                                      <Monitor />
                                      Capture window
                                    </button>
                                    <p>Up to 5 files · 5 MB total</p>
                                  </>
                                ) : (
                                  <p>File uploads are off for this workspace.</p>
                                )}
                                {space.records && (
                                  <button type="button" onClick={() => select(space.id, 'Records')}>
                                    <Files />
                                    Find a record
                                  </button>
                                )}
                              </>
                            )}
                          </section>
                        )}
                      </>
                    )}
                    <span className="composer-gap" />
                    <button
                      className="primary"
                      aria-label={active === 'Private' ? 'Save note' : 'Send'}
                      disabled={(!draft.trim() && !files.length) || !!busy || reading}
                    >
                      <ArrowUp />
                    </button>
                  </div>
                </div>
                <small id="audience">
                  {active === 'Team' ? <UsersRound /> : <LockKeyhole />}
                  {active === 'Team'
                    ? 'Shared with ' + space.name
                    : active === 'Agent'
                      ? 'Private chat · ' + space.name
                      : 'Private to you'}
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
          {browserSpace && <Browser key={web.key} space={browserSpace} />}
        </section>
      )}
      {cadOpen && cad && <CadPane key={cad.name} drawing={cad} close={() => setCad(undefined)} />}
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
        />
      )}
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<App />);

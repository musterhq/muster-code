import {NAV_AUTO_COLLAPSE_WIDTH} from './responsiveNav';
import {linkOpenedPull, migrateChatPulls} from './chatLinks';
import {endsWithTab} from './deviceSessions.ts';
import {askStopChoice, type StopChoice} from './stopChoice';
import type {
  ApprovalDecision,
  Chat,
  FollowUpMode,
  Commands,
  ChangedFile,
  ContextTelemetry,
  FileEntry,
  Folder,
  ProviderInfo,
  SkillEntry,
  PluginEntry,
  ReasoningEffort,
  MemoryEntry,
  Snapshot,
  TimelineDigest,
  TimelineItem,
  TimelineReplay,
} from '../shared/protocol';
import {TIMELINE_PAGE} from '../shared/protocol';
import type {ReviewBaseline} from '../shared/domains/review-protocol';
import {reviewBaselineFor} from './reviewState';
import type {ScopedComputerRef} from '../shared/scoped-computer-protocol';
import {SETTING_DEFAULTS,normalizeSettings,type AppSettings,type SettingKey} from '../shared/domains/settings-protocol';
import {browserScopeProfile, browserURL} from '../shared/browser-protocol';
import {isRemoteFolderPath} from '../shared/domains/remote-protocol';
import {isLoopbackHost, previewUrl} from '../shared/preview';
import type {AutomationView} from '../shared/domains/automations-protocol';
import {filePresentation} from './components/filePresentation';
import {cleanIpcError, isNotGitRepository} from './components/resourceErrors';
import { BridgeError, getBridge, invoke, subscribe } from './bridge';
import { refusalText } from './roleReasons';
import { markAttachmentsSent, runtimeMessage } from './composerBridge';
import { focusComposer } from './focus';
import {newChatTarget,type ChatTarget} from './chatNavigation';
import { killChatTerminals, requestTerminal } from './processSummary';
import { shareStructure } from './structuralShare';
import { TimelineReplica } from './timeline-replica';
import { recordTransport } from './connectionHealth';
import { MAX_TABS, readWorkspace, saveWorkspace } from './workspacePersistence';
import { showHiddenFiles, writeShowHiddenFiles } from './fileTreePrefs';

export type LoadPhase = 'idle' | 'loading' | 'ready' | 'error';

export interface Loadable<T> {
  phase: LoadPhase;
  value?: T;
  error?: string;
}

import type {RichKind} from '../shared/rich-fence';

export interface WorkspaceTab {
  id: string;
  /** 'git' is the one Git surface per folder (Changes · History · Pull request). The older 'changes', 'history' and
   *  'pullRequest' kinds are only read from saved workspaces and are mapped onto 'git' on restore. */
  kind: 'files' | 'git' | 'changes' | 'file' | 'diff' | 'subagents' | 'browser' | 'computer' | 'processes' | 'attachment' | 'pullRequest' | 'history' | 'conflict' | 'canvas' | 'sideChat' | 'pluginUi' | 'inbox' | 'liveView' | 'rich' | 'device' | 'links';
  /** kind: 'git' only — which segment is showing. */
  gitView?: GitView;
  /** kind: 'diff' — comparison local to this tab, independent of the Changes picker. */
  reviewBaseline?: ReviewBaseline;
  /** kind: 'device' only (#363): the simulator UDID or emulator serial; absent for the device picker tab. */
  deviceId?: string;
  /** kind: 'canvas' only (WRK-12). */
  canvasId?: string;
  /** kind: 'rich' only (visuals): what the block shows and its source (Mermaid text, chart JSON, report HTML). */
  richKind?: RichKind;
  richSource?: string;
  /** kind: 'pluginUi' only (EXT-10): the plugin (its folder id) and the app it declares. */
  pluginId?: string;
  appName?: string;
  scope?:ScopedComputerRef;
  /** kind: 'git' (History) — a commit to select when the view opens (a blame gutter click). */
  sha?: string;
  projectShell?: boolean;
  browserProfileId?: string;
  url?: string;
  folderId?: string;
  path?: string;
  title: string;
  line?: number;
  chatId?: string;
  /** kind: 'attachment' only — the id staged/sent under this chat; `path` carries its file name (reused for icon/extension lookups). */
  attachmentId?: string;
  /** kind: 'git' (Pull request) — the PR number; absent for the "Create pull request" form. */
  prNumber?: number;
  /** A single click in the tree opens or replaces this one italic tab; a double-click, an edit or a pin makes it permanent. */
  preview?: boolean;
  /** Pinned tabs sort first and are excluded from "Close others"/"Close to the right" targets that would close them. */
  pinned?: boolean;
}

export type GitView = 'changes' | 'review' | 'pullLog' | 'history' | 'pullRequest';

export type NoticeKind = 'success' | 'error' | 'info';
export interface NoticeAction { label: string; run: () => unknown }
/** Errors stay until dismissed; identical ones coalesce into one row with a count. */
export interface Notice {
  /** How long an action stays offered (an automatic hand-back's Undo lasts about two minutes). */
  lifetimeMs?: number;
  id: number;
  message: string;
  kind: NoticeKind;
  count: number;
  action?: NoticeAction;
  /** A second choice beside the action (the hand-back countdown's "Keep working"). */
  secondary?: NoticeAction;
  /** A live countdown: the message is re-rendered every second from `format(secondsLeft)` until `endsAt` (ms since epoch). */
  countdown?: { endsAt: number; format: (seconds: number) => string };
}
/** A window narrower than the auto-collapse width starts with the sidebar already out of the way, so the first paint is the final layout (no jump when responsiveNav first runs). */
const NAV_NARROW_AT_START = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(`(max-width: ${NAV_AUTO_COLLAPSE_WIDTH - 1}px)`).matches && (()=>{try{return localStorage.getItem('muster.navHidden')!=='true';}catch{return true;}})();
/** True when the sidebar was folded away only because the window was narrow, so widening the window brings it back. */
export const navAutoCollapsedAtStart: boolean = NAV_NARROW_AT_START;

export type SettingsSection = 'phone' | 'general' | 'appearance' | 'chat' | 'providers' | 'models' | 'memory' | 'plugins' | 'environments' | 'automations' | 'integrations' | 'shortcuts' | 'diagnostics' | 'storage' | 'server';

export type FileBody = {native?: boolean; text: string; truncated: boolean; revision?: string; encodingWarning?: boolean; asset?: Commands['files.asset']['output']; document?:Commands['files.document']['output']; workbook?:Commands['files.workbook']['output']};

export interface AppState {
  /** Settings › Chat "Follow-up behavior": what Enter does while a turn runs (this Mac). */
  followUpMode: FollowUpMode;
  screen: 'work' | 'providers' | 'projects' | 'plugins' | 'memory' | 'settings' | 'automations' | 'hub' | 'compare' | 'pulls' | 'issues' | 'usage';
  /** screen 'issues' (#1331): one folder to open the list on; taken once by the screen. */
  issuesFolderId?: string;
  /** Bumps on each openIssuesScreen, so a second visit with a folder re-applies it. */
  issuesRequest?: number;
  /** screen 'pulls' (#1331): one folder to open the list on (the Git tab's Pull requests button); taken once by the screen. */
  pullsFolderId?: string;
  /** Bumps on each openPullsScreen, so a second visit with a folder re-applies it. */
  pullsRequest?: number;
  /** screen 'compare' (#175): the comparison on screen. */
  compareId?: string;
  /** Scheduled agent work; kept live by `automationsChanged` events once loaded. */
  automations: Loadable<AutomationView[]>;
  bridgeAvailable: boolean;
  boot: Loadable<true>;
  snapshot: Snapshot | null;
  activeChatId: string | null;
  /** One-shot, renderer-only destination. Object identity distinguishes repeated clicks. */
  pendingJump?: {chatId: string; itemId: string};
  answering?: ReadonlySet<string>;
  timelines: Record<string, Loadable<TimelineItem[]>>;
  /** A long chat opens on its latest rows. 'more': older rows exist and are not loaded yet; 'loading': a page is on its way;
   *  'error': the last page failed (scrolling up tries again). No entry: the whole history is loaded. */
  timelineEarlier: Record<string, 'more' | 'loading' | 'error'>;
  /** #1245: what views summarizing a whole chat need from the rows above its loaded page (`loadTimelineDigest`). */
  timelineDigests: Record<string, TimelineDigest>;
  /** Latest context-window telemetry per chat; live events overwrite restored rows. */
  contextTelemetry: Record<string, ContextTelemetry>;
  /** In-flight sends keyed by chat id; cleared when the run event arrives or fails. */
  sending: Record<string, boolean>;
  composerDrafts: Record<string, { text: string; revision: number; error?: string }>;
  sendErrors: Record<string, string>;
  notices: Notice[];
  /** Stable identity for this chat's independent resource tab set. */
  workspaceScope: string;
  tabs: WorkspaceTab[];
  activeTabId: string | null;
  /** File tabs with unsaved edits; closing one asks for confirmation. */
  dirtyTabs: Record<string, boolean>;
  providers: Loadable<ProviderInfo[]>;
  skills: Loadable<SkillEntry[]>;
  plugins: Loadable<PluginEntry[]>;
  /** #729: bumps when cached plugin logos change, so views holding their own catalog reload it. */
  pluginIconsRevision: number;
  pluginView: 'skills'|'plugins';
  /** Revealed provider identities; entries expire via remask timers in the view. */
  revealed: Record<string, string>;
  files: Record<string, Loadable<FileEntry[]>>;
  fileBodies: Record<string, Loadable<FileBody>>;
  diffs: Record<string, Loadable<{ before: string; after: string; truncated: boolean }>>;
  gitChanges: Record<string, Loadable<ChangedFile[]>>;
  navWidth: number;
  resourcesHidden: boolean;
  rightPaneMode: 'resources' | 'activity';
  showInlineFileDiffs: boolean;
  /** User choice for the floating right-side summary card (Codex-style). */
  summaryHidden: boolean;
  /** How the always-present summary card sits over the conversation, picked from the centre column's width:
   *  'float' fits in the side margin, 'reserve' gives the transcript a right gutter, 'overlay' is a compact card
   *  over the transcript's right margin (collapsible to a pill). Only `summaryHidden` ever hides it. */
  summaryLayout: 'float' | 'reserve' | 'overlay';
  navHidden: boolean;
  memory: Loadable<MemoryEntry[]>;
  memorySearch: string;
  memoryFolderId: string | undefined;
  /** Runtime-persisted preferences (dataDir/settings.json), cached locally for first paint. */
  settings: AppSettings;
  settingsSection: SettingsSection;
  routineAssistantId?:string;
}

const NAV_KEY = 'muster.navWidth';
const SETTINGS_CACHE = 'muster.settings.v1';
/** Last known runtime settings, so text size and overrides apply before the bridge answers. */
function cachedSettings(): AppSettings {
  try {
    const cached = localStorage.getItem(SETTINGS_CACHE);
    if (cached) return normalizeSettings(JSON.parse(cached));
    return {...SETTING_DEFAULTS, 'chat.inlineDiffs': localStorage.getItem('muster.showInlineFileDiffs') !== 'false'};
  } catch { return SETTING_DEFAULTS; }
}
const initialSettings = cachedSettings();
let settingsCacheMissing = true;
try { settingsCacheMissing = !localStorage.getItem(SETTINGS_CACHE); } catch {}
/** Guards every module-scope localStorage read so importing this module never throws where storage is unavailable (private windows, tests). */
function readLocal(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
export const NAV_DEFAULT = 280;
export const NAV_MIN = 180;
export const NAV_MAX = 320;

function workspaceScope(snapshot: Snapshot | null, chatId: string | null, prior?: string): string {
  if (!chatId) return 'personal';
  const chat = snapshot?.chats.find(candidate => candidate.id === chatId);
  // F44: a snapshot that momentarily lacks the active chat (a stop/recovery transition) must not swap
  // its resource tabs for an empty scope — that collapsed Terminal + Browser mid-run.
  if (!chat && prior?.startsWith(`chat:${chatId}|`)) return prior;
  return chat
    ? `chat:${chat.id}|project:${chat.projectId ?? ''}|folder:${chat.folderId ?? ''}`
    : `chat:${chatId}`;
}

let state: AppState = {
  followUpMode: readFollowUpMode(),
  screen: 'work',
  automations: {phase: 'idle'},
  memory: {phase: 'idle'},
  memorySearch: '',
  memoryFolderId: undefined,
  bridgeAvailable: getBridge() !== null,
  boot: { phase: 'idle' },
  snapshot: null,
  activeChatId: null,
  timelines: {},
  timelineEarlier: {},
  timelineDigests: {},
  contextTelemetry: {},
  sending: {},
  composerDrafts: {},
  sendErrors: {},
  notices: [],
  // Resource tabs are restored only after the host identifies the active
  // chat. Never paint a previous chat's files while boot is resolving.
  tabs: [],
  activeTabId: null,
  dirtyTabs: {},
  workspaceScope: 'personal',
  providers: { phase: 'idle' },
  skills: { phase: 'idle' },
  plugins: { phase: 'idle' },
  pluginIconsRevision: 0,
  pluginView: 'skills',
  revealed: {},
  files: {},
  fileBodies: {},
  diffs: {},
  gitChanges: {},
  navHidden: readLocal('muster.navHidden')==='true'||NAV_NARROW_AT_START,
  resourcesHidden: readLocal('muster.resourcesHidden')==='true' || readLocal('muster.resourcesHidden')===null,
  rightPaneMode: readLocal('muster.rightPaneMode')==='activity' ? 'activity' : 'resources',
  showInlineFileDiffs: initialSettings['chat.inlineDiffs'],
  settings: initialSettings,
  settingsSection: 'general',
  summaryHidden: readLocal('muster.summaryHidden')==='true',
  summaryLayout: 'float',
  navWidth: clampNav(Number(readLocal(NAV_KEY)) || NAV_DEFAULT),
};

// Keep a small warm cache while durable transcripts remain in SQLite. Open
// subagent resources and the selected chat are protected independently.
const timelineAccess = new Map<string, number>();
let timelineAccessSequence = 0;
// Each cached transcript holds full tool output; 3 keeps chat switching instant without unbounded renderer growth.
const INACTIVE_TIMELINE_CACHE_LIMIT = 3;
// Budget text in UTF-16 bytes, conservatively counting output even when it shares storage.
// Measure immutable arrays only on first use as inactive history, never on active streaming.
const INACTIVE_TEXT_BUDGET = 16 * 1024 * 1024;
const textSizes = new WeakMap<readonly TimelineItem[], number>();
function inactiveTextBytes(items?: readonly TimelineItem[]): number {
  if (!items) return 0;
  const cached = textSizes.get(items);
  if (cached !== undefined) return cached;
  let bytes = 0;
  for (const item of items) {
    const output = item.data?.output;
    bytes += 2 * (item.text.length + (typeof output === 'string' ? output.length : 0));
    if (bytes > INACTIVE_TEXT_BUDGET) break;
  }
  textSizes.set(items, bytes);
  return bytes;
}
const listeners = new Set<() => void>();
let noticeSeq = 0;

export function clampNav(width: number): number {
  return Math.min(NAV_MAX, Math.max(NAV_MIN, Math.round(width)));
}

export function getState(): AppState {
  return state;
}

export function subscribeStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function set(patch: Partial<AppState>): void {
  const priorScope = state.workspaceScope;
  const nextState = { ...state, ...patch };
  const jump = nextState.pendingJump;
  if (jump && (nextState.activeChatId !== jump.chatId || nextState.screen !== 'work' ||
    (('snapshot' in patch || 'pendingJump' in patch) && !nextState.snapshot?.attention?.chats.some(chat =>
      chat.chatId === jump.chatId && chat.requests.some(request => request.itemId === jump.itemId))))) {
    nextState.pendingJump = undefined;
  }
  const nextScope = workspaceScope(nextState.snapshot, nextState.activeChatId, priorScope);
  const scopeChanged = priorScope !== nextScope;
  if (scopeChanged) {
    saveWorkspace(localStorage, {tabs:state.tabs,activeTabId:state.activeTabId}, priorScope);
    const restored = readWorkspace(localStorage, nextScope);
    nextState.tabs = restored.tabs;
    nextState.activeTabId = restored.activeTabId;
    nextState.workspaceScope = nextScope;
    nextState.fileBodies = {};
    nextState.diffs = {};
    if (state.boot.phase === 'idle' && localStorage.getItem('muster.resourcesHidden') === null && restored.tabs.length > 0) {
      nextState.resourcesHidden = false;
    }
  }
  // Remember deliberate chat selection, not a background snapshot's updatedAt changes.
  if ('activeChatId' in patch && nextState.activeChatId !== state.activeChatId) {
    const target = newChatTarget(nextState.snapshot?.chats.find(chat=>chat.id===nextState.activeChatId),nextState.snapshot,lastChatTarget());
    if(target.folderId)try {localStorage.setItem('muster.lastChatTarget.v1',JSON.stringify(target));} catch {}
  }
  state = nextState;
  if ('timelines' in patch || 'activeChatId' in patch || 'tabs' in patch) {
    const protectedIds = new Set([state.activeChatId, ...state.tabs.map(tab=>tab.chatId), ...timelineReads.keys()]);
    const inactive = Object.keys(state.timelines).filter(id=>!protectedIds.has(id)).sort((a,b)=>(timelineAccess.get(b)??0)-(timelineAccess.get(a)??0));
    let remaining = INACTIVE_TEXT_BUDGET, kept = 0;
    let trimmed: AppState['timelines'] | undefined;
    for (const id of inactive) {
      const bytes = inactiveTextBytes(state.timelines[id]?.value);
      if (kept < INACTIVE_TIMELINE_CACHE_LIMIT && bytes <= remaining) {
        remaining -= bytes;
        kept++;
        continue;
      }
      trimmed ??= {...state.timelines};
      delete trimmed[id];
      timelineReplicas.delete(id);
      timelineAccess.delete(id);
    }
    if (trimmed) {
      const earlier = {...state.timelineEarlier};
      for (const id of Object.keys(earlier)) if (!trimmed[id]) delete earlier[id];
      const digests = {...state.timelineDigests};
      for (const id of Object.keys(digests)) if (!trimmed[id]) delete digests[id];
      state = {...state, timelines:trimmed, timelineEarlier:earlier, timelineDigests:digests};
    }
  }
  if ('tabs' in patch || 'activeTabId' in patch) saveWorkspace(localStorage, {tabs:state.tabs, activeTabId:state.activeTabId}, state.workspaceScope);
  for (const l of listeners) l();
  if (('tabs' in patch || scopeChanged) && state.boot.phase === 'ready') syncResourceWatches();
}

/** `retry` adds a Retry action that re-runs the failed operation. */
export function notifyError(cause: unknown, retry?: () => unknown): void { pushNotice(errorText(cause), {kind:'error', ...(retry ? {action:{label:'Retry', run:retry}} : {})}); }
export function notifySuccess(message: string, action?: NoticeAction): void { pushNotice(message, {kind:'success', ...(action ? {action} : {})}); }

const MAX_NOTICES = 4;
const noticeTimers = new Map<number, ReturnType<typeof setTimeout>>();
let noticesHeld = false;
/** Success confirms briefly (longer when it offers Undo); errors persist until dismissed. */
export function noticeLifetime(notice: Pick<Notice, 'kind' | 'action'> & { lifetimeMs?: number }): number | null {
  if (notice.lifetimeMs && notice.kind !== 'error') return notice.lifetimeMs;
  return notice.kind === 'error' ? null : notice.kind === 'success' && !notice.action ? 4000 : 6000;
}
function scheduleNotice(notice: Notice): void {
  clearTimeout(noticeTimers.get(notice.id));
  noticeTimers.delete(notice.id);
  const lifetime = noticeLifetime(notice);
  if (lifetime === null || noticesHeld) return;
  noticeTimers.set(notice.id, setTimeout(() => dismissNotice(notice.id), lifetime));
}

/** Runtime notices carry no kind; failures among them must not vanish on a timer. */
export function runtimeNoticeKind(message: string): NoticeKind {
  return /\b(could not|couldn't|cannot|can't|failed|failure|unavailable|not available|stopped|error|denied)\b/i.test(message) ? 'error' : 'info';
}

export function pushNotice(message: string, options: {kind?: NoticeKind; action?: NoticeAction; secondary?: NoticeAction; countdown?: Notice['countdown']; lifetimeMs?: number} = {}): number {
  const kind = options.kind ?? 'info';
  // An Undo reverts one specific change, so two of them never merge into a row that could revert only the last.
  const same = options.action?.label === 'Undo' ? undefined : state.notices.find(n => n.message === message && n.kind === kind && n.action?.label === options.action?.label);
  if (same) {
    const next = {...same, count: same.count + 1, ...(options.action ? {action: options.action} : {})};
    set({notices: state.notices.map(n => n.id === same.id ? next : n)});
    scheduleNotice(next);
    return same.id;
  }
  const notice: Notice = {id: ++noticeSeq, message, kind, count: 1, ...(options.action ? {action: options.action} : {}), ...(options.secondary ? {secondary: options.secondary} : {}), ...(options.countdown ? {countdown: options.countdown} : {}), ...(options.lifetimeMs ? {lifetimeMs: options.lifetimeMs} : {})};
  let notices = [...state.notices, notice];
  while (notices.length > MAX_NOTICES) {
    // Drop the oldest transient row first; persistent errors leave only when errors alone overflow. The notice just
    // pushed is never the one dropped: it may carry the Undo for something that already happened.
    const older = notices.filter(n => n !== notice);
    const drop = older.find(n => n.kind !== 'error') ?? older[0]!;
    clearTimeout(noticeTimers.get(drop.id)); noticeTimers.delete(drop.id);
    notices = notices.filter(n => n !== drop);
  }
  set({notices});
  scheduleNotice(notice);
  return notice.id;
}

export function dismissNotice(id: number): void {
  clearTimeout(noticeTimers.get(id));
  noticeTimers.delete(id);
  if (state.notices.some(n => n.id === id)) set({ notices: state.notices.filter((n) => n.id !== id) });
  // The stack unmounts when empty, so no pointerleave will arrive to release a hold.
  if (!state.notices.length) noticesHeld = false;
}

/** A pointer over the stack pauses expiry so a reader can reach Undo. */
export function holdNotices(hold: boolean): void {
  if (noticesHeld === hold) return;
  noticesHeld = hold;
  if (hold) { for (const timer of noticeTimers.values()) clearTimeout(timer); noticeTimers.clear(); }
  else for (const notice of state.notices) scheduleNotice(notice);
}

export function runNoticeSecondary(id: number): void {
  const action = state.notices.find(n => n.id === id)?.secondary;
  dismissNotice(id);
  if (action) void Promise.resolve().then(action.run).catch(cause => notifyError(cause));
}
export function runNoticeAction(id: number): void {
  const action = state.notices.find(n => n.id === id)?.action;
  dismissNotice(id);
  if (action) void Promise.resolve().then(action.run).catch(cause => notifyError(cause));
}

/** Every surface's error text goes through here, so none of them ever show Electron's IPC boilerplate
 * ("Error invoking remote method 'muster:invoke': Error: …") — only the underlying message, with the
 * failing command kept as light context. */
function errorText(cause: unknown): string {
  // A refusal from a hosted server is said in words (who can help), never as a command name (roleReasons.ts).
  const refusal = refusalText(cause);
  if (refusal) return refusal;
  return cause instanceof BridgeError
    ? `${cause.command}: ${cleanIpcError(cause)}`
    : cause instanceof Error
      ? cleanIpcError(cause)
      : String(cause);
}

// ---------------------------------------------------------------------------
// Boot & events

let unsubscribe: (() => void) | null = null;
let removeFocusRefresh: (()=>void) | undefined;
const timelineReplicas = new Map<string, TimelineReplica>();
const timelineReads = new Map<string, Promise<void>>();
function timelineReplica(chatId: string): TimelineReplica {
  let replica = timelineReplicas.get(chatId);
  if (!replica) {
    const created = replica = new TimelineReplica();
    created.onResync = itemId => resyncTimelineItem(chatId, created, itemId);
    timelineReplicas.set(chatId, replica);
  }
  return replica;
}
/** #1229: appends to one streaming message did not fit (a missed event, a reload): read that message alone, not the chat. */
const timelineItemResyncs = new Set<string>();
function resyncTimelineItem(chatId: string, replica: TimelineReplica, itemId: string): void {
  const key = `${chatId}\u0000${itemId}`;
  if (timelineItemResyncs.has(key)) return;
  timelineItemResyncs.add(key);
  void invoke('chat.timelineItem', {id: chatId, itemId}).then(({item}) => {
    if (timelineReplicas.get(chatId) !== replica) return;
    // A row that is gone was replaced or restored; only a whole read can say what stands in its place.
    if (!item) return void readTimeline(chatId);
    replica.resyncItem(item);
    publishTimeline(chatId);
  }, () => timelineReplicas.get(chatId) === replica ? readTimeline(chatId) : undefined).finally(() => timelineItemResyncs.delete(key));
}
function publishTimeline(chatId: string): void {
  const replica = timelineReplicas.get(chatId), value = replica?.value;
  const shown = state.timelines[chatId];
  const patch: Partial<AppState> = {};
  if (value && !(shown?.phase === 'ready' && shown.value === value.items)) patch.timelines = {...state.timelines, [chatId]: {phase: 'ready', value: value.items}};
  const earlier = earlierPatch(chatId, replica?.hasEarlier ? (state.timelineEarlier[chatId] === 'loading' ? 'loading' : 'more') : undefined);
  if (earlier) patch.timelineEarlier = earlier;
  if (patch.timelines || patch.timelineEarlier) set(patch);
}
function earlierPatch(chatId: string, next: AppState['timelineEarlier'][string] | undefined): AppState['timelineEarlier'] | undefined {
  if (state.timelineEarlier[chatId] === next) return undefined;
  const earlier = {...state.timelineEarlier};
  if (next) earlier[chatId] = next; else delete earlier[chatId];
  return earlier;
}
/** A re-read keeps every row the reader already paged in; a first read takes the latest page. */
function timelineWindow(chatId: string): {limit: number; fromSeq?: number} {
  const start = timelineReplicas.get(chatId)?.startSeq;
  return {limit: TIMELINE_PAGE, ...(start !== undefined ? {fromSeq: start} : {})};
}
const earlierReads = new Map<string, Promise<boolean>>();
/** The next page up of a long chat (scrolling to the top), or every older row at once (`all`: in-chat find, or a jump to
 *  a row that is not loaded). True when rows were added. A page read never re-reads the rows already held. */
export function loadEarlierTimeline(chatId: string, options: {all?: boolean} = {}): Promise<boolean> {
  const running = earlierReads.get(chatId);
  if (running) return options.all ? running.then(() => loadEarlierTimeline(chatId, options)) : running;
  const replica = timelineReplicas.get(chatId);
  if (!replica?.value || !replica.hasEarlier || replica.startSeq === undefined) return Promise.resolve(false);
  const beforeSeq = replica.startSeq;
  const earlier = earlierPatch(chatId, 'loading');
  if (earlier) set({timelineEarlier: earlier});
  const task = (async () => {
    try {
      const page = await invoke('chat.timeline', {id: chatId, compact: true, beforeSeq, ...(options.all ? {} : {limit: TIMELINE_PAGE})});
      const current = timelineReplicas.get(chatId);
      // A re-read or an evicted chat replaced the replica meanwhile: this page no longer joins it.
      const added = current === replica && current.startSeq === beforeSeq && current.prepend(page);
      // Settle 'loading' from whatever replica holds the chat now, so the next scroll can ask again.
      const settled = state.timelineEarlier[chatId] === 'loading' ? earlierPatch(chatId, current?.hasEarlier ? 'more' : undefined) : undefined;
      if (settled) set({timelineEarlier: settled});
      publishTimeline(chatId);
      return added;
    } catch (cause) {
      const now = timelineReplicas.get(chatId);
      const failed = earlierPatch(chatId, now === replica ? 'error' : now?.hasEarlier ? 'more' : undefined);
      if (failed) set({timelineEarlier: failed});
      notifyError(cause);
      return false;
    } finally {
      earlierReads.delete(chatId);
    }
  })();
  earlierReads.set(chatId, task);
  return task;
}

const digestReads = new Map<string, Promise<void>>();
/** #1245: one read of what the Summary card, the composer's message history, the turn list and the import banner need from
 *  the rows above a long chat's loaded page, so they show the whole chat as before without reading every row. Views ask
 *  for it (`useChatHistory`); opening the chat does not. A failed read changes nothing and the next view retries. */
export function loadTimelineDigest(chatId: string): Promise<void> {
  const running = digestReads.get(chatId);
  if (running) return running;
  const replica = timelineReplicas.get(chatId);
  if (state.timelineDigests[chatId] || !replica?.hasEarlier || replica.startSeq === undefined) return Promise.resolve();
  const beforeSeq = replica.startSeq;
  const task = (async () => {
    try {
      const digest = await invoke('chat.timelineDigest', {id: chatId, beforeSeq});
      // The chat was evicted or re-read whole meanwhile: nothing to join.
      if (timelineReplicas.get(chatId) === replica && state.timelines[chatId]) set({timelineDigests: {...state.timelineDigests, [chatId]: digest}});
    } catch { /* the views keep the loaded rows until a later read succeeds */ } finally { digestReads.delete(chatId); }
  })();
  digestReads.set(chatId, task);
  return task;
}
function dropTimelineDigest(chatId: string): void {
  if (!state.timelineDigests[chatId]) return;
  const digests = {...state.timelineDigests}; delete digests[chatId];
  set({timelineDigests: digests});
}
/** A changed row the digest holds (a late status on an old edit) replaces its copy there. */
const digestIndexes = new WeakMap<TimelineDigest, Map<string, number>>();
function patchTimelineDigest(chatId: string, items: readonly TimelineItem[]): void {
  const digest = state.timelineDigests[chatId];
  if (!digest || !items.length) return;
  let index = digestIndexes.get(digest);
  if (!index) { index = new Map(digest.items.map((item, position) => [item.id, position])); digestIndexes.set(digest, index); }
  let next: TimelineItem[] | undefined;
  for (const item of items) {
    const position = index.get(item.id);
    if (position !== undefined) (next ??= digest.items.slice())[position] = item;
  }
  if (!next) return;
  const patched = {...digest, items: next};
  digestIndexes.set(patched, index);
  set({timelineDigests: {...state.timelineDigests, [chatId]: patched}});
}
const NO_HISTORY: readonly TimelineItem[] = [];
const olderCache = new WeakMap<TimelineDigest, {start: number | undefined; items: readonly TimelineItem[]}>();
/** The digest rows above what the chat holds now (rows paged in since the digest was read are left to the page). */
export function olderHistory(current: AppState, chatId: string): readonly TimelineItem[] {
  const digest = current.timelineEarlier[chatId] ? current.timelineDigests[chatId] : undefined;
  if (!digest) return NO_HISTORY;
  const start = timelineReplicas.get(chatId)?.startSeq;
  const cached = olderCache.get(digest);
  if (cached && cached.start === start) return cached.items;
  let low = 0, high = digest.seqs.length;
  if (start !== undefined) while (low < high) { const middle = (low + high) >>> 1; if (digest.seqs[middle]! < start) low = middle + 1; else high = middle; }
  const items = start === undefined ? digest.items : low === digest.items.length ? digest.items : digest.items.slice(0, low);
  olderCache.set(digest, {start, items});
  return items;
}
const historyCache = new WeakMap<readonly TimelineItem[], {older: readonly TimelineItem[]; items: readonly TimelineItem[]}>();
/** What a view summarizing the whole chat reads: the loaded rows, preceded by the digest of the rows above them. The same
 *  as the loaded rows once the whole history is loaded. */
export function chatHistory(current: AppState, chatId: string): readonly TimelineItem[] {
  const loaded = current.timelines[chatId]?.value ?? NO_HISTORY;
  const older = olderHistory(current, chatId);
  if (!older.length) return loaded;
  const cached = historyCache.get(loaded);
  if (cached && cached.older === older) return cached.items;
  const items = older.concat(loaded);
  historyCache.set(loaded, {older, items});
  return items;
}

export async function boot(): Promise<void> {
  if (!state.bridgeAvailable) {
    set({ boot: { phase: 'error', error: 'Agent runtime is not connected.' } });
    return;
  }
  set({ boot: { phase: 'loading' } });
  unsubscribe?.();
  removeFocusRefresh?.();
  let refreshingFocus = false;
  let focusTimer: number | undefined;
  const refreshVisible = () => {
    // Main intentionally suppresses events for a hidden window. Reconcile its
    // durable state on focus rather than relying on another token arriving. A
    // snapshot that just arrived is already current, so focus churn (alt-tab,
    // dialogs) costs nothing; otherwise settle for a moment before fetching.
    // Open resource listings always reconcile at once (files changed while another app had focus).
    for (const folderId of new Set(state.tabs.map(tab=>tab.folderId))) if(folderId) void refreshResources(folderId);
    if (Date.now() - lastSnapshotAt < FOCUS_REFRESH_FRESH_MS) return;
    clearTimeout(focusTimer);
    focusTimer = window.setTimeout(refreshNow, FOCUS_REFRESH_DEBOUNCE_MS);
  };
  const refreshNow = () => {
    if (refreshingFocus) return;
    refreshingFocus = true;
    if (state.automations.phase !== 'idle') void loadAutomations(true);
    const revision = snapshotRevision();
    void invoke('app.snapshot', undefined).then(snapshot => {
      if (revision === snapshotRevision()) applySnapshot(snapshot);
      const id = state.activeChatId;
      if (!id) return;
      const replica = timelineReplicas.get(id);
      if (!replica?.value) return readTimeline(id);
      if (replica.needsSnapshot) return catchUpTimeline(id);
      // A focus refresh may follow missed events. Compare cursors, then replay only what changed (#1239).
      return invoke('chat.timelineRevision', {id}).then(result => {
        if (state.activeChatId === id && (result?.revision !== replica.value?.revision || replica.needsSnapshot)) return catchUpTimeline(id);
      }, () => state.activeChatId === id ? readTimeline(id) : undefined);
    }).catch(cause => notifyError(cause)).finally(() => { refreshingFocus = false; });
  };
  window.addEventListener('focus',refreshVisible);
  removeFocusRefresh = () => { clearTimeout(focusTimer); window.removeEventListener('focus',refreshVisible); };
  unsubscribe = subscribe((event) => {
    if (event.type === 'snapshot') applySnapshot(event.snapshot);
    else if (event.type === 'chatLinksChanged') {
      // #1331: links land on the chat at once; the next snapshot agrees.
      const snapshot = state.snapshot;
      if (snapshot?.chats.some(chat => chat.id === event.chatId)) set({snapshot: {...snapshot, chats: snapshot.chats.map(chat => {
        if (chat.id !== event.chatId) return chat;
        const {links: _previous, ...rest} = chat;
        return event.links.length ? {...rest, links: event.links} : rest;
      })}});
    }
    else if (event.type === 'fileMoved') remapFileTab(event.folderId, event.from, event.to);
    else if (event.type === 'workspaceChanged') void refreshResources(event.folderId);
    else if (event.type === 'chatSelected') void selectChat(event.chatId).then(()=>focusComposer());
    else if (event.type === 'timelinePatch') {
      // Unopened chats need no transcript allocation. Their sidebar status is
      // supplied by snapshots; selecting one fetches its durable baseline.
      if (event.chatId !== state.activeChatId && !state.timelines[event.chatId]) return;
      const replica = timelineReplica(event.chatId);
      replica.patch(event.patch);
      publishTimeline(event.chatId);
      patchTimelineDigest(event.chatId, event.patch.items);
      if (replica.needsSnapshot) void catchUpTimeline(event.chatId);
      refreshAfterAgentEdits(event.chatId, event.patch.items);
    } else if (event.type === 'timelineStale') {
      // The window was hidden and events were held back: re-read what is shown (the active chat is marked read, as on select).
      if (state.timelines[event.chatId]) void readTimeline(event.chatId, event.chatId === state.activeChatId);
    } else if (event.type === 'timeline') {
      timelineReplicas.delete(event.chatId);
      const earlier = {...state.timelineEarlier}; delete earlier[event.chatId];
      const digests = {...state.timelineDigests}; delete digests[event.chatId];
      set({
        timelineDigests: digests,
        timelines: {
          ...state.timelines,
          [event.chatId]: { phase: 'ready', value: event.items },
        },
        timelineEarlier: earlier,
      });
    } else if (event.type === 'contextTelemetry') {
      set({ contextTelemetry: { ...state.contextTelemetry, [event.chatId]: event.telemetry } });
    } else if (event.type === 'notice') pushNotice(event.message, {kind: runtimeNoticeKind(event.message)});
    else if (event.type === 'settingsChanged') applySettings(event.values);
    else if (event.type === 'pluginIconsChanged') { set({pluginIconsRevision: state.pluginIconsRevision + 1}); if (state.plugins.phase === 'ready') void loadPlugins(true); }
    else if (event.type === 'automationsChanged') set({automations: {phase: 'ready', value: event.automations}});
  });
  try {
    // A push delivered while the initial pull was in flight already won.
    const revision = snapshotRevision();
    const snapshot = await invoke('app.snapshot', undefined);
    if (revision === snapshotRevision()) applySnapshot(snapshot);
    set({ boot: { phase: 'ready', value: true } });
    void loadSettings();
    void migrateChatPulls().catch(() => undefined);
    syncResourceWatches();
    if (state.activeChatId) void loadTimeline(state.activeChatId);
  } catch (cause) {
    set({ boot: { phase: 'error', error: errorText(cause) } });
  }
}

let snapshotRevisionValue = 0;
let lastSnapshotAt = 0;
export const FOCUS_REFRESH_FRESH_MS = 2000;
export const FOCUS_REFRESH_DEBOUNCE_MS = 150;
/** Bumps once per runtime snapshot (not for local draft edits); lets views tell runtime truth from their own optimism. */
export function snapshotRevision(): number { return snapshotRevisionValue; }

function shareSnapshot(previous: Snapshot | null, next: Snapshot): Snapshot {
  return previous ? shareStructure(previous, next) : next;
}

function applySnapshot(snapshot: Snapshot): void {
  snapshotRevisionValue++;
  lastSnapshotAt = Date.now();
  // Snapshots are authoritative for chats/folders/projects. The active chat is
  // ours once the user picked one; only adopt the host's suggestion initially.
  const activeChatId =
    state.activeChatId && snapshot.chats.some((c) => c.id === state.activeChatId)
      ? state.activeChatId
      : (snapshot.activeChatId ?? snapshot.chats.find((c) => !c.archived)?.id ?? null);
  // Drafts live in `composerDrafts` only (consumers read them from there); snapshot chats keep the
  // persisted text so a keystroke never rebuilds `snapshot`.
  let answering = state.answering;
  if (answering?.size && snapshot.attention) {
    const live = new Set(snapshot.attention.chats.flatMap(chat => chat.requests.map(r => r.itemId)));
    answering = new Set([...answering].filter(id => live.has(id) || submitting.has(id)));
  }
  set({ snapshot: shareSnapshot(state.snapshot, snapshot), activeChatId, answering });
  if (activeChatId && !state.timelines[activeChatId]) void loadTimeline(activeChatId);
  if (activeChatId) void loadContextTelemetry(activeChatId);
}

export function activeChat(): Chat | null {
  return state.snapshot?.chats.find((c) => c.id === state.activeChatId) ?? null;
}

function lastChatTarget():ChatTarget {
  try {const value:unknown=JSON.parse(localStorage.getItem('muster.lastChatTarget.v1')??'null');
    if(value&&typeof value==='object'){
      const target=value as ChatTarget;
      return {folderId:typeof target.folderId==='string'?target.folderId:undefined,projectId:typeof target.projectId==='string'?target.projectId:undefined};
    }
  } catch {}
  return {};
}
export function defaultNewChatTarget():ChatTarget {return newChatTarget(activeChat(),state.snapshot,lastChatTarget());}

// ---------------------------------------------------------------------------
// Chats

export function consumePendingJump(jump: NonNullable<AppState['pendingJump']>): boolean {
  if (state.pendingJump !== jump) return false;
  set({pendingJump: undefined});
  return true;
}

export async function selectChat(id: string, itemId?: string): Promise<void> {
  timelineAccess.set(id, ++timelineAccessSequence);
  set({ activeChatId: id, screen: 'work', pendingJump: itemId ? {chatId: id, itemId} : undefined });
  void loadContextTelemetry(id);
  await readTimeline(id, true);
}

const pendingContextTelemetry = new Set<string>();

/** Restore persisted telemetry once per chat; never clobbers a live update. */
async function loadContextTelemetry(id: string): Promise<void> {
  if (state.contextTelemetry[id] || pendingContextTelemetry.has(id)) return;
  pendingContextTelemetry.add(id);
  try {
    const telemetry = await invoke('chat.contextTelemetry', { id });
    if (!state.contextTelemetry[id]) set({ contextTelemetry: { ...state.contextTelemetry, [id]: telemetry } });
  } catch {
    // Unknown stays unavailable; retry on the next selection.
  } finally {
    pendingContextTelemetry.delete(id);
  }
}

async function readTimeline(id: string, select = false): Promise<void> {
  timelineAccess.set(id, ++timelineAccessSequence);
  const existing = timelineReads.get(id);
  if (existing) {
    await existing;
    if (select && state.activeChatId === id) await readTimeline(id, true);
    return;
  }
  if (!state.timelines[id]?.value) set({timelines: {...state.timelines, [id]: {phase: 'loading'}}});
  let succeeded = false;
  const task = (async () => {
    try {
      const snapshot = await invoke('chat.timeline', {id, select, compact:true, ...timelineWindow(id)});
      timelineReplica(id).snapshot(snapshot);
      publishTimeline(id);
      succeeded = true;
    } catch (cause) {
      if (state.timelines[id]?.value) notifyError(cause);
      else set({timelines: {...state.timelines, [id]: {phase: 'error', error: errorText(cause)}}});
    }
  })();
  timelineReads.set(id, task);
  try { await task; } finally {
    timelineReads.delete(id);
    // A fast switch may have protected this chat solely because its read was in flight.
    if (state.activeChatId !== id && state.timelines[id]) {
      set({timelines:state.timelines});
    }
  }
  // Only a genuine missing revision schedules recovery; failed reads do not
  // create a retry loop. New events or the explicit Retry action can retry.
  if (succeeded && timelineReplicas.get(id)?.needsSnapshot) void readTimeline(id);
}

/** #1239: missed events (a gap in the patch revisions, a hidden window, a stale stream) are replayed from the
 *  runtime's per-chat revision log: only the rows changed after the replica's revision cross the bridge. The
 *  runtime answers reset when it cannot replay that cursor (an Edit › Replace removed rows); then, and when the
 *  view has no baseline yet, the whole snapshot is read as before. */
const timelineCatchUps = new Map<string, Promise<void>>();
async function catchUpTimeline(id: string): Promise<void> {
  const running = timelineCatchUps.get(id);
  if (running) return running;
  const task = (async () => {
    const replica = timelineReplicas.get(id);
    const after = replica?.value?.revision;
    if (after === undefined || timelineReads.has(id)) return readTimeline(id);
    let replay: TimelineReplay;
    try { replay = await invoke('chat.timelineSince', {id, after}); }
    catch { return readTimeline(id); }
    // Rows may have been removed (Edit › Replace): the digest of the older rows is read again.
    if (replay.reset || !Array.isArray(replay.items)) { dropTimelineDigest(id); return readTimeline(id); }
    patchTimelineDigest(id, replay.items);
    // A snapshot or newer patches may have landed while this was in flight; the replica ignores what it already has.
    replica!.patch({items: replay.items, revision: replay.revision, after: replay.after, ...(replay.seqs ? {seqs: replay.seqs} : {})});
    publishTimeline(id);
    if (replica!.needsSnapshot) return readTimeline(id);
  })();
  timelineCatchUps.set(id, task);
  try { await task; } finally { timelineCatchUps.delete(id); }
}

/** PER-14: one freshness probe for a silent running chat. Reads the durable timeline; a newer revision
 *  than the replica means events were missed (subscription broke on a healthy transport) and resyncs it.
 *  Transport health is recorded by bridge.invoke itself. */
export async function probeTimeline(id: string, timeoutMs = 4_000): Promise<'live' | 'resynced' | 'failed'> {
  const local = timelineReplicas.get(id)?.value?.revision;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Timeline probe timed out')), timeoutMs); });
  try {
    // #39: a silent chat usually has not changed; the revision alone says so without copying its whole history.
    const {revision} = await Promise.race([invoke('chat.timelineRevision', {id}), deadline]);
    if (local !== undefined && revision <= local) return 'live';
    if (local !== undefined) {
      // #1239: a known baseline replays only the missed rows.
      const replay = await Promise.race([invoke('chat.timelineSince', {id, after: local}), deadline]);
      const replica = timelineReplica(id);
      if (replay.reset || !Array.isArray(replay.items)) dropTimelineDigest(id);
      else {
        patchTimelineDigest(id, replay.items);
        replica.patch({items: replay.items, revision: replay.revision, after: replay.after, ...(replay.seqs ? {seqs: replay.seqs} : {})});
        publishTimeline(id);
        if (!replica.needsSnapshot) return 'resynced';
      }
    }
    const snapshot = await Promise.race([invoke('chat.timeline', {id, compact:true, ...timelineWindow(id)}), deadline]);
    timelineReplica(id).snapshot(snapshot);
    publishTimeline(id);
    return 'resynced';
  } catch (cause) {
    if (cause instanceof Error && /timed out/.test(cause.message)) recordTransport({ok: false, error: cause});
    return 'failed';
  } finally { clearTimeout(timer); }
}

async function loadTimeline(id: string): Promise<void> {
  if (state.timelines[id]?.phase === 'ready') return;
  await readTimeline(id);
}

export function retryTimeline(id: string): void {
  set({ timelines: { ...state.timelines, [id]: { phase: 'idle' } } });
  void loadTimeline(id);
}

/** Opens a new chat; `draft` prefills its composer (Codex's prefilled "Record a skill" conversation). */
export async function createChat(folderId?: string, projectId?: string, options: {draft?: string; inheritFrom?: string} = {}): Promise<string | undefined> {
  try {
    const chat = await invoke('chat.create', { folderId, projectId, ...(options.inheritFrom ? { inheritFrom: options.inheritFrom } : {}) });
    set({ activeChatId: chat.id, screen: 'work' });
    if (options.draft) setComposerDraft(chat.id, options.draft);
    await loadTimeline(chat.id);
    return chat.id;
  } catch (cause) {
    notifyError(cause);
    return undefined;
  }
}

/** A hoisted declaration: it runs while `state` initializes, before any module constant exists.
 *  Enter while a run is going steers it by default; Queue is the opt-in (Cmd/Ctrl+Enter does the other one either way). */
function readFollowUpMode(): FollowUpMode {
  try { return localStorage.getItem('muster.followUpMode') === 'queue' ? 'queue' : 'steer'; } catch { return 'steer'; }
}
export function setFollowUpMode(mode: FollowUpMode): void {
  if (state.followUpMode !== mode) set({followUpMode: mode});
  try { localStorage.setItem('muster.followUpMode', mode); } catch { /* this session only */ }
}

type ChatPatch = { title?: string; pinned?: boolean; archived?: boolean; draft?: string; mode?: Chat['mode']; model?: string; projectId?: string | null };
const quoted = (title: string) => `“${title.length > 40 ? `${title.slice(0, 39)}…` : title}”`;
/** Archive, unpin and project moves confirm with an Undo that reverts exactly that change. */
function undoFor(prior: Chat, patch: ChatPatch): {message: string; revert: ChatPatch} | null {
  if (patch.archived === true && !prior.archived) return {message: `Archived ${quoted(prior.title)}`, revert: {archived: false}};
  if (patch.pinned === false && prior.pinned) return {message: `Unpinned ${quoted(prior.title)}`, revert: {pinned: true}};
  if (patch.projectId !== undefined && (patch.projectId ?? undefined) !== prior.projectId) {
    const project = patch.projectId ? state.snapshot?.projects.find(candidate => candidate.id === patch.projectId)?.name : undefined;
    return {message: project ? `Moved ${quoted(prior.title)} to ${project}` : `Removed ${quoted(prior.title)} from its project`, revert: {projectId: prior.projectId ?? null}};
  }
  return null;
}

export async function updateChat(
  id: string,
  patch: ChatPatch,
  options: {undoable?: boolean} = {},
): Promise<boolean> {
  // Optimistic local apply so pin/rename/archive feel immediate; the returned
  // chat (and subsequent snapshots) reconcile. On failure, restore the prior
  // chat so the UI does not show unpersisted state.
  const prior = state.snapshot?.chats.find((c) => c.id === id);
  if (state.snapshot && prior) {
    set({
      snapshot: {
        ...state.snapshot,
        chats: state.snapshot.chats.map((c) => (c.id === id ? { ...c, ...patch, projectId: patch.projectId === undefined ? c.projectId : patch.projectId ?? undefined } : c)),
      },
    });
  }
  try {
    const result = await invoke('chat.update', { id, ...patch });
    // Main may decline an archive after its confirmation dialog and return the chat unchanged: no Undo then.
    const applied = !result || (patch.archived === undefined || result.archived === patch.archived) && (patch.pinned === undefined || result.pinned === patch.pinned);
    const undo = options.undoable !== false && prior && applied ? undoFor(prior, patch) : null;
    if (undo) notifySuccess(undo.message, {label: 'Undo', run: () => updateChat(id, undo.revert, {undoable: false})});
    return true;
  } catch (cause) {
    if (state.snapshot && prior) {
      set({
        snapshot: {
          ...state.snapshot,
          chats: state.snapshot.chats.map((c) => (c.id === id ? prior : c)),
        },
      });
    }
    notifyError(cause, () => updateChat(id, patch, options));
    return false;
  }
}

export async function movePin(id: string, direction: 'up' | 'down'): Promise<void> {
  try {
    await invoke('chat.movePin', { id, direction });
  } catch (cause) {
    notifyError(cause, () => movePin(id, direction));
  }
}

/** UX-12/UX-23: optimistic drag reorder of the pinned list; a refused order restores the previous one and says why. */
export async function reorderPins(chatIds: string[]): Promise<boolean> {
  const before = state.snapshot;
  if (before) {
    const slot = new Map(chatIds.map((chatId, index) => [chatId, index + 1] as const));
    set({ snapshot: { ...before, chats: before.chats.map(chat => slot.has(chat.id) ? { ...chat, pinOrder: slot.get(chat.id)! } : chat) } });
  }
  try { await invoke('chat.reorderPins', { chatIds }); return true; }
  catch (cause) { if (before && state.snapshot) set({ snapshot: { ...state.snapshot, chats: before.chats } }); notifyError(cause); return false; }
}

/** NAV-05: optimistic folder reorder (drag) and the Move up/down equivalent. */
export async function reorderFolders(folderIds: string[]): Promise<boolean> {
  const before = state.snapshot;
  if (before) {
    const byId = new Map(before.folders.map(folder => [folder.id, folder] as const));
    const folders = folderIds.flatMap(folderId => byId.get(folderId) ?? []);
    if (folders.length === before.folders.length) set({ snapshot: { ...before, folders } });
  }
  try { await invoke('folder.reorder', { folderIds }); return true; }
  catch (cause) { if (before && state.snapshot) set({ snapshot: { ...state.snapshot, folders: before.folders } }); notifyError(cause); return false; }
}
export async function moveFolder(id: string, direction: 'up' | 'down'): Promise<void> {
  try { await invoke('folder.move', { id, direction }); } catch (cause) { notifyError(cause, () => moveFolder(id, direction)); }
}

/** CHAT-15: snooze never stops a run or touches the draft. Undo wakes it again (manual: no notification). */
export async function snoozeChat(id: string, choice: { until?: string; untilActivity?: boolean }, label?: string): Promise<boolean> {
  try {
    const chat = await invoke('chat.snooze', { id, ...choice });
    notifySuccess(label ? `Snoozed “${chat.title}” · ${label}` : `Snoozed “${chat.title}”`, { label: 'Undo', run: () => void wakeChat(id, true) });
    return true;
  } catch (cause) { notifyError(cause); return false; }
}
export async function wakeChat(id: string, quiet = false): Promise<void> {
  try { const chat = await invoke('chat.wake', { id }); if (!quiet) notifySuccess(`“${chat.title}” is awake`); }
  catch (cause) { notifyError(cause); }
}

const draftTimers = new Map<string, number>();
const draftWrites = new Map<string, Promise<boolean>>();

/** Local edit identity survives composer unmounts and delayed send replies. */
export function setComposerDraft(id: string, text: string): void {
  const previous = state.composerDrafts[id];
  set({
    composerDrafts: { ...state.composerDrafts, [id]: { text, revision: (previous?.revision ?? 0) + 1 } },
  });
  clearTimeout(draftTimers.get(id));
  draftTimers.set(id, window.setTimeout(() => void flushComposerDraft(id), 250));
}

/** Serialize saves per chat; a late save can never overwrite a newer edit. */
export function flushComposerDraft(id: string): Promise<boolean> {
  clearTimeout(draftTimers.get(id));
  draftTimers.delete(id);
  const writing = draftWrites.get(id);
  if (writing) return writing;
  const save = (async () => {
    let draft = state.composerDrafts[id];
    while (draft) {
      try {
        await invoke('chat.update', { id, draft: draft.text });
      } catch (cause) {
        if (state.composerDrafts[id]?.revision !== draft.revision) {
          draft = state.composerDrafts[id];
          continue;
        }
        set({ composerDrafts: { ...state.composerDrafts, [id]: { ...draft, error: errorText(cause) } } });
        return false;
      }
      if (state.composerDrafts[id]?.revision === draft.revision) {
        if (draft.error) set({ composerDrafts: { ...state.composerDrafts, [id]: { text: draft.text, revision: draft.revision } } });
        return true;
      }
      draft = state.composerDrafts[id];
    }
    return true;
  })();
  const result = save.finally(() => { draftWrites.delete(id); });
  draftWrites.set(id, result);
  return result;
}

/**
 * One pending request ID per chat/draft. A retry after an ambiguous IPC
 * failure reuses the same ID so the host can dedupe; a changed draft gets a
 * fresh ID. Cleared only on acknowledged success.
 */
const pendingSends: Record<string, { requestId: string; text: string; extras: string; attachmentIds: string[] }> = {};
/** Structured composer chips that travel beside the visible text. */
export interface SendExtras { skillIds?: string[]; pluginIds?: string[]; effort?: ReasoningEffort; /** #920: this chat's explicit Fast choice, sent so the runtime follows what the composer shows. */ fast?: boolean }

export async function sendMessage(id: string, text: string, skill?: string | SendExtras, attachmentIds: string[] = []): Promise<boolean> {
  if (state.sending[id] || (!text.trim() && !attachmentIds.length)) return false;
  const extras: SendExtras = typeof skill === 'string' ? { skillIds: [skill] } : skill ?? {};
  const skillIds = extras.skillIds?.filter(Boolean) ?? [], pluginIds = extras.pluginIds?.filter(Boolean) ?? [];
  const key = JSON.stringify([skillIds, pluginIds, extras.effort ?? null, extras.fast ?? null]);
  const submittedDraft = state.composerDrafts[id];
  const pending = pendingSends[id];
  const requestId =
    pending && pending.text === text && pending.extras === key && pending.attachmentIds.join('\n') === attachmentIds.join('\n') ? pending.requestId : crypto.randomUUID();
  pendingSends[id] = { requestId, text, attachmentIds, extras: key };
  const { [id]: _previousError, ...sendErrors } = state.sendErrors;
  set({ sending: { ...state.sending, [id]: true }, sendErrors });
  try {
    if (!(await flushComposerDraft(id))) throw new Error('Draft could not be saved. Retry after resolving the storage error.');
    // A single skill keeps the original `skillId` field so older runtimes still accept it.
    const payload = { id, text, requestId, ...(skillIds.length === 1 ? { skillId: skillIds[0] } : skillIds.length ? { skillIds } : {}), ...(pluginIds.length ? { pluginIds } : {}), ...(extras.effort ? { effort: extras.effort } : {}), ...(extras.fast !== undefined ? { fast: extras.fast } : {}), ...(attachmentIds.length ? { attachmentIds } : {}) };
    await invoke('chat.send', payload);
    delete pendingSends[id];
    markAttachmentsSent(attachmentIds);
    const currentDraft = state.composerDrafts[id];
    if (currentDraft === submittedDraft || (submittedDraft && currentDraft?.revision === submittedDraft.revision)) {
      setComposerDraft(id, '');
    }
    await flushComposerDraft(id);
    return true;
  } catch (cause) {
    // The composer shows the runtime's own sentence; the toast keeps the command for diagnosis.
    set({ sendErrors: { ...state.sendErrors, [id]: runtimeMessage(cause) } });
    notifyError(cause);
    return false;
  } finally {
    const { [id]: _done, ...rest } = state.sending;
    set({ sending: rest });
  }
}

const WORKING_CHILD = new Set(['running', 'stopping', 'waiting', 'queued', 'reconnecting']);
/** #44: Stop on a chat that started chats which are still working asks: stop all, this chat only, or nothing. */
async function stopChoice(id: string): Promise<StopChoice> {
  const chat = state.snapshot?.chats.find(entry => entry.id === id);
  // A second press while the run is already stopping (Force stop) never asks again.
  if (chat?.status === 'stopping') return 'one';
  // A service without delegation (an older Muster Server, a test bridge) answers nothing or fails: Stop then stops the chat.
  const children: unknown = await invoke('delegation.children', { chatId: id }).catch(() => []);
  const working = (Array.isArray(children) ? children as { title: string; status: string }[] : []).filter(child => WORKING_CHILD.has(child?.status));
  if (!working.length) return 'one';
  return askStopChoice(chat?.title || 'This chat', working.map(child => child.title));
}

export async function stopChat(id: string): Promise<void> {
  try {
    const choice = await stopChoice(id);
    if (choice === 'cancel') return;
    await invoke('chat.stop', { id });
    if (choice === 'all') await invoke('delegation.stopChildren', { chatId: id });
  } catch (cause) {
    notifyError(cause, () => stopChat(id));
  }
}

// A parent may display the same provider request as its child. Lock the
// underlying request across both views, but let the runtime resolve the card ID.
const submitting = new Set<string>();
type AnswerTarget = string | TimelineItem;
function requestKey(target: AnswerTarget): string {
  if (typeof target === 'string') return target;
  const source = target.data?.delegated as {itemId?: unknown} | undefined;
  return typeof source?.itemId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(source.itemId) ? source.itemId : target.id;
}

export function requestUnavailable(current: AppState, target: AnswerTarget): boolean {
  const key = requestKey(target);
  if (current.answering?.has(key)) return true;
  if (typeof target !== 'string') {
    if (target.status !== 'pending') return true;
    // ask_user continues immediately. Its persisted card is answerable even
    // after the turn ends and never owns a blocking attention resolver.
    if (target.kind === 'question' && target.data?.method === 'item/tool/requestUserInput' &&
        target.data.nonBlocking === true) return false;
  }
  const live = current.snapshot?.attention;
  return !!live && !live.chats.some(c => c.requests.some(r => r.itemId === key));
}

export async function answerOnce(target: AnswerTarget, action: () => Promise<unknown>): Promise<void> {
  if (requestUnavailable(state, target)) throw new Error('This request is no longer available.');
  const key = requestKey(target);
  submitting.add(key);
  set({answering: new Set(state.answering).add(key)});
  let accepted = false;
  try {
    await action();
    accepted = true;
  } finally {
    submitting.delete(key);
    // A snapshot can arrive before the IPC promise resolves. Keep a completed
    // blocking request locked only until its live resolver disappears.
    const live = state.snapshot?.attention;
    if (!accepted || (live && !live.chats.some(c => c.requests.some(r => r.itemId === key)))) {
      const answering = new Set(state.answering);
      answering.delete(key);
      set({answering});
    }
  }
}

export async function respondApproval(id: string, decision: ApprovalDecision): Promise<void> {
  try {
    await answerOnce(id, () => invoke('approval.respond', { id, approved: decision !== 'decline', decision }));
  } catch (cause) {
    notifyError(cause);
  }
}

export async function respondQuestion(target: AnswerTarget, answers: Record<string, {answers: string[]}>): Promise<boolean> {
  try {
    const id = typeof target === 'string' ? target : target.id;
    await answerOnce(target, () => invoke('question.respond', { id, answers }));
    return true;
  } catch (cause) {
    notifyError(cause);
    return false;
  }
}

// ---------------------------------------------------------------------------
// Folders & projects

/** Resolves to the added folder (null when the picker was cancelled or failed) so callers can target it (F2). */
export async function pickFolder(): Promise<Folder | null> {
  try {
    // Host also emits a snapshot event with the new folder.
    return await invoke('folder.pick', undefined);
  } catch (cause) {
    notifyError(cause);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Workspace tabs

export function setResourcesHidden(hidden:boolean):void {
  set({resourcesHidden:hidden});
  try{localStorage.setItem('muster.resourcesHidden',String(hidden));}catch{}
}

export function setSummaryHidden(hidden:boolean):void {
  set({summaryHidden:hidden});
  try{localStorage.setItem('muster.summaryHidden',String(hidden));}catch{}
}
export function setSummaryLayout(layout:AppState['summaryLayout']):void { if (state.summaryLayout!==layout) set({summaryLayout:layout}); }
/** Header toggle: the one and only way the summary card is hidden or shown, at every width. */
export function toggleSummary():void { setSummaryHidden(!state.summaryHidden); }

/** Switch the shared right-hand surface without closing or re-scoping resource tabs. */
export function setRightPaneMode(mode:'resources'|'activity', visible=true):void {
  set({rightPaneMode:mode, resourcesHidden:!visible});
  try {
    localStorage.setItem('muster.rightPaneMode',mode);
    localStorage.setItem('muster.resourcesHidden',String(!visible));
  } catch {}
}

/** `preview` opens (or replaces) the single italic preview tab; permanent opens never hit MAX_TABS via a preview slot. */
export function openTab(tab: WorkspaceTab, options: {preview?: boolean} = {}): void {
  const existing = state.tabs.find((t) => t.id === tab.id);
  if (existing) {
    // Reopening an already-open tab never demotes it back to a preview.
    set({
      tabs: state.tabs.map(t=>t.id===tab.id?{...t,...tab,preview:t.preview && options.preview!==false}:t),
      activeTabId: tab.id, resourcesHidden: false, rightPaneMode: 'resources',
    });
    rememberVisibleResourcePane();
    return;
  }
  const nextTab: WorkspaceTab = {...tab, preview: options.preview === true};
  const previewTab = options.preview ? state.tabs.find(t => t.preview) : undefined;
  let tabs: WorkspaceTab[];
  if (previewTab) {
    // Replace the existing preview tab in place; its cached body is stale for the new path.
    tabs = state.tabs.map(t => t.id === previewTab.id ? nextTab : t);
    const {[previewTab.id]: _body, ...fileBodies} = state.fileBodies;
    const {[previewTab.id]: _diff, ...diffs} = state.diffs;
    set({tabs, fileBodies, diffs, activeTabId: nextTab.id, resourcesHidden: false, rightPaneMode: 'resources'});
    rememberVisibleResourcePane();
    return;
  }
  if (!options.preview && state.tabs.length >= MAX_TABS) { pushNotice('Close a resource tab before opening another.'); return; }
  tabs = [...state.tabs, nextTab];
  set({tabs, activeTabId: nextTab.id, resourcesHidden: false, rightPaneMode: 'resources'});
  rememberVisibleResourcePane();
}

/** An in-progress edit marks the tab dirty (unsaved dot) and promotes it out of preview. */
export function setTabDirty(id: string, dirty: boolean): void {
  if (Boolean(state.dirtyTabs[id]) === dirty) return;
  const {[id]: _drop, ...rest} = state.dirtyTabs;
  set({dirtyTabs: dirty ? {...state.dirtyTabs, [id]: true} : rest});
  if (dirty) makeTabPermanent(id);
}

/** A double-click, an edit or a pin promotes a preview tab to a permanent one (same id, same position). */
export function makeTabPermanent(id: string): void {
  const tab = state.tabs.find(t => t.id === id);
  if (!tab || !tab.preview) return;
  set({tabs: state.tabs.map(t => t.id === id ? {...t, preview: false} : t)});
}

export function pinTab(id: string, pinned: boolean): void {
  const tab = state.tabs.find(t => t.id === id);
  if (!tab) return;
  set({tabs: state.tabs.map(t => t.id === id ? {...t, pinned, preview: pinned ? false : t.preview} : t)});
}

/** Drag-to-reorder and Alt+Shift+Left/Right; `toIndex` is clamped to the strip. */
export function reorderTab(id: string, toIndex: number): void {
  const from = state.tabs.findIndex(t => t.id === id);
  if (from < 0) return;
  const to = Math.max(0, Math.min(state.tabs.length - 1, toIndex));
  if (from === to) return;
  const tabs = [...state.tabs];
  const [moved] = tabs.splice(from, 1);
  tabs.splice(to, 0, moved);
  set({tabs});
}

export function moveTabDirection(id: string, direction: 'left' | 'right'): void {
  const index = state.tabs.findIndex(t => t.id === id);
  if (index < 0) return;
  reorderTab(id, index + (direction === 'left' ? -1 : 1));
}

/** Bulk closes share single close's protection: tabs with unsaved edits are kept open, never silently discarded. */
function keepDirtyNotice(candidates: readonly WorkspaceTab[]): Set<string> {
  const dirty = new Set(candidates.filter(t => state.dirtyTabs[t.id]).map(t => t.id));
  if (dirty.size) pushNotice(`${dirty.size === 1 ? '1 tab' : `${dirty.size} tabs`} with unsaved changes ${dirty.size === 1 ? 'was' : 'were'} kept open.`, {kind: 'info'});
  return dirty;
}

/** Shared by Close Others / Close to the Right. Browser and Terminal tabs own native resources, so they
 *  close exactly as a single close does (browser.close, then removal; shells are ended) instead of
 *  vanishing from the strip while their web view or PTYs keep running. */
function closeBulk(anchorId: string, candidates: readonly WorkspaceTab[], activateAnchor: boolean): void {
  const keptDirty = keepDirtyNotice(candidates);
  const closing = candidates.filter(t => !keptDirty.has(t.id));
  if (!closing.length) { if (activateAnchor && state.activeTabId !== anchorId) set({activeTabId: anchorId}); return; }
  for (const tab of closing) if (tab.kind === 'processes' && tab.chatId) killChatTerminals(tab.chatId);
  const browsers = closing.filter(t => t.kind === 'browser');
  const closedIds = new Set(closing.filter(t => t.kind !== 'browser').map(t => t.id));
  if (closedIds.size) {
    const {fileBodies, diffs} = pruneClosed(closedIds);
    const activeClosed = !!state.activeTabId && (closedIds.has(state.activeTabId) || browsers.some(t => t.id === state.activeTabId));
    set({tabs: state.tabs.filter(t => !closedIds.has(t.id)), fileBodies, diffs, activeTabId: activateAnchor || activeClosed ? anchorId : state.activeTabId});
  } else if (activateAnchor) set({activeTabId: anchorId});
  for (const tab of browsers) closeTab(tab.id);
}

export function closeOtherTabs(id: string): void {
  if (!state.tabs.some(t => t.id === id)) return;
  closeBulk(id, state.tabs.filter(t => t.id !== id && !t.pinned), true);
}

export function closeTabsToRight(id: string): void {
  const index = state.tabs.findIndex(t => t.id === id);
  if (index < 0) return;
  closeBulk(id, state.tabs.filter((t, i) => i > index && !t.pinned), false);
}

function pruneClosed(closedIds: Set<string>): {fileBodies: AppState['fileBodies']; diffs: AppState['diffs']} {
  return {
    fileBodies: Object.fromEntries(Object.entries(state.fileBodies).filter(([tabId]) => !closedIds.has(tabId))),
    diffs: Object.fromEntries(Object.entries(state.diffs).filter(([tabId]) => !closedIds.has(tabId))),
  };
}

function rememberVisibleResourcePane():void {
  try { localStorage.setItem('muster.rightPaneMode','resources'); localStorage.setItem('muster.resourcesHidden','false'); } catch {}
}

const closingBrowserTabs = new Set<string>();
/** The agent's per-chat browser tab id (see agentBrowserOwner in main). */
export const AGENT_BROWSER_TAB = /^browser:agent-/;
export function closeTab(id: string): void {
  const tab = state.tabs.find(tab => tab.id === id);
  // An agent's browser session outlives its tab: closing the tab hands the session back to its picture-in-picture.
  if (tab?.kind === 'browser' && AGENT_BROWSER_TAB.test(id)) { removeTab(id); return; }
  if (tab?.kind === 'browser') {
    if (closingBrowserTabs.has(id)) return;
    closingBrowserTabs.add(id);
    void invoke('browser.close', {owner:id}).then(() => removeTab(id)).catch(error => pushNotice(`Browser could not close. Its tab was kept so you can retry. ${error instanceof Error ? error.message : String(error)}`, {kind:'error', action:{label:'Retry', run:()=>closeTab(id)}})).finally(() => closingBrowserTabs.delete(id));
    return;
  }
  // Closing the Terminal resource ends its shells (Codex/VS Code parity) instead of leaving PTYs running
  // with nothing in the UI to show it — see killChatTerminals.
  if (tab?.kind === 'processes' && tab.chatId) killChatTerminals(tab.chatId);
  removeTab(id);
}
function removeTab(id: string): void {
  // #363: the user's own device session ends with its tab; an agent's goes back to its picture-in-picture.
  const closing = state.tabs.find(t=>t.id===id);
  if (closing?.kind === 'device' && endsWithTab(closing.deviceId)) void invoke('devices.close', {id: closing.deviceId!}).catch(() => undefined);
  const index = state.tabs.findIndex(t=>t.id===id);
  const tabs = state.tabs.filter((t) => t.id !== id);
  const { [id]: _body, ...fileBodies } = state.fileBodies;
  const { [id]: _diff, ...diffs } = state.diffs;
  const { [id]: _dirty, ...dirtyTabs } = state.dirtyTabs;
  set({
    tabs,
    fileBodies,
    diffs,
    dirtyTabs,
    activeTabId:
      state.activeTabId === id ? (tabs[Math.min(index,tabs.length-1)]?.id ?? null) : state.activeTabId,
    // Closing the last resource gives the conversation its width back.
    ...(tabs.length === 0 ? {resourcesHidden: true} : {}),
  });
  if (tabs.length === 0) try { localStorage.setItem('muster.resourcesHidden','true'); } catch {}
}

function remapFileTab(folderId: string, from: string, to: string): void {
  if (from === to) return;
  const basename = to.split('/').pop() || to;
  const remaps = [
    {kind:'file' as const, oldId:`file:${folderId}:${from}`, newId:`file:${folderId}:${to}`, title:basename},
    {kind:'diff' as const, oldId:`diff:${folderId}:${from}`, newId:`diff:${folderId}:${to}`, title:`Diff: ${basename}`},
  ];
  const changes = remaps.filter(remap=>state.tabs.some(tab=>tab.id===remap.oldId));
  if (!changes.length) return;
  const replacements = new Map(changes.map(remap=>[remap.oldId,remap]));
  const targetIds = new Set(state.tabs.filter(tab=>!replacements.has(tab.id)).map(tab=>tab.id));
  const tabs = state.tabs.flatMap(tab=>{
    const remap = replacements.get(tab.id);
    if (!remap) return [tab];
    // Keep an already-open destination tab as the canonical reference.
    if (targetIds.has(remap.newId)) return [];
    targetIds.add(remap.newId);
    return [{...tab,id:remap.newId,path:to,title:remap.title}];
  });
  const activeTabId = replacements.get(state.activeTabId ?? '')?.newId ?? state.activeTabId;
  const fileBodies = {...state.fileBodies};
  const diffs = {...state.diffs};
  for (const remap of changes) {
    delete fileBodies[remap.oldId];
    delete diffs[remap.oldId];
    // File format and Git content may both change at the destination.
    if (!state.tabs.some(tab=>tab.id===remap.newId)) {
      delete fileBodies[remap.newId];
      delete diffs[remap.newId];
    }
  }
  set({tabs,fileBodies,diffs,activeTabId});
}

export function activateTab(id: string): void {
  if (!state.tabs.some(tab=>tab.id===id)) return;
  set({ activeTabId: id, resourcesHidden: false, rightPaneMode: 'resources' });
  rememberVisibleResourcePane();
}

/** Lazily reconnect a restored tab; missing paths remain recoverable errors. */
export function hydrateTab(tab: WorkspaceTab): void {
  if (tab.kind === 'files' || tab.kind === 'changes' || tab.kind === 'git') {
    if (!state.files[dirKey(tab.folderId!, '')]) void loadDir(tab.folderId!, '');
    if (!state.gitChanges[tab.folderId!]) void loadGitChanges(tab.folderId!);
  } else if (tab.kind === 'file' && !state.fileBodies[tab.id]) void openFile(tab.folderId!, tab.path!);
  else if (tab.kind === 'diff' && !state.diffs[tab.id]) void openDiff(tab.folderId!, tab.path!);
  else if ((tab.kind === 'subagents' || tab.kind === 'processes' || tab.kind === 'sideChat') && tab.chatId && !state.timelines[tab.chatId]) void readTimeline(tab.chatId);
}

export function openFilesTab(folderId: string, folderName: string): void {
  openTab({ id: `files:${folderId}`, kind: 'files', folderId, title: folderName });
  void loadDir(folderId, '');
  void loadGitChanges(folderId);
}

/**
 * The one Git tab per folder: Changes · History · Pull request segments. Every Git entry point (summary card rows,
 * launch tiles, ⌘K, blame, the + menu) lands here; reopening switches the segment instead of adding a tab.
 */
export function openGitTab(folderId: string, folderName: string, view: GitView = 'changes', extra: {sha?: string; prNumber?: number} = {}): void {
  const tab: WorkspaceTab = {id: `git:${folderId}`, kind: 'git', folderId, title: `Git · ${folderName}`, gitView: view};
  if (view === 'history' && extra.sha) tab.sha = extra.sha;
  // openTab merges into an open tab: a PR number set here replaces the old one, an explicit undefined (the create
  // form) clears it, and Changes/History leave it alone so the Pull request segment keeps its target.
  if (view === 'pullRequest') tab.prNumber = extra.prNumber;
  openTab(tab);
  if (view === 'changes' || view === 'review') void loadGitChanges(folderId);
}
/** Switch the Git tab's segment in place (the segmented header). */
export function setGitView(tabId: string, view: GitView): void {
  const tab = state.tabs.find(t => t.id === tabId);
  if (!tab || tab.gitView === view) return;
  set({tabs: state.tabs.map(t => t.id === tabId ? {...t, gitView: view} : t)});
}
export function openChangesTab(folderId: string, folderName: string): void {
  openGitTab(folderId, folderName, 'changes');
}
/** GIT-11: commit history / compare view of a folder. `sha` preselects a commit (kept on the tab so a remount lands on it). */
export function openHistoryTab(folderId: string, folderName: string, sha?: string): void {
  openGitTab(folderId, folderName, 'history', sha ? {sha} : {});
}
/** GIT-13: the per-file merge-conflict resolver. */
export function openConflictTab(folderId: string, path: string): void {
  openTab({id:`conflict:${folderId}:${path}`,kind:'conflict',folderId,path,title:`Resolve: ${path.split('/').pop() ?? path}`});
}

/** SBX-12/17: the chat's durable mailbox. */
export function openInboxTab(chatId: string, title: string): void {
  openTab({id:`inbox:${chatId}`, kind:'inbox', chatId, title:`Inbox · ${title}`});
}
/** #1331: the chat's Linked items (pull requests and issues it links to). */
export function openLinkedItemsTab(chatId: string): void {
  openTab({id:`links:${chatId}`, kind:'links', chatId, title:'Linked items'});
}
export function openSubagentsTab(chatId: string, folderId: string | undefined, folderName: string): void {
  openTab({id:`subagents:${chatId}`, kind:'subagents', ...(folderId ? {folderId} : {}), chatId, title:`Subagents · ${folderName}`});
}

export function openComputerTab(scope:ScopedComputerRef,label:string):void {
  openTab({id:`computer:${scope.kind}:${scope.id}`,kind:'computer',scope,title:`Computer · ${label}`});
}
export function openProcessesTab(chatId:string,label:string):void {
  void label; // every terminal surface is simply "Terminal"
  requestTerminal(chatId);
  openTab({id:`processes:${chatId}`,kind:'processes',chatId,title:'Terminal'});
}

/** Click-to-open (composer tiles, sent-message attachments, queued chips): unhides the pane and focuses this chat-scoped
 * attachment's tab, opening a new one only the first time — `openTab` already re-focuses an existing id. */
export function openAttachmentTab(chatId: string, attachmentId: string, name: string): void {
  openTab({id: `attachment:${chatId}:${attachmentId}`, kind: 'attachment', chatId, attachmentId, path: name, title: name});
}

/** A pull request in the Git tab's Pull request segment (GIT-12). */
/** A link in a reply or the log gets its own stable tab. The repository’s Git tab stays where it was. */
export function openPullResource(folderId:string, number:number, title:string, url:string, chatId?:string):void {
  if(chatId)void linkOpenedPull(chatId,url);
  openTab({id:`pull:${folderId}:${number}`,kind:'pullRequest',folderId,prNumber:number,url,
    title:title.trim() || `PR #${number}`,...(chatId?{chatId}:{})});
}
export function openPullRequestTab(folderId: string, number: number, title?: string): void {
  void title;
  openGitTab(folderId, folderName(folderId), 'pullRequest', {prNumber: number});
}

/** The in-app "Create pull request" form for a folder's checked-out branch (GIT-07), in the same segment. */
export function openCreatePullRequestTab(folderId: string): void {
  openGitTab(folderId, folderName(folderId), 'pullRequest');
}
function folderName(folderId: string): string {
  return state.snapshot?.folders.find(folder => folder.id === folderId)?.name ?? 'Repository';
}

// Adapted from openTerminalLinkInPreview (7d83e0ca). Copyright (c) 2026 T3 Tools Inc., MIT.
// Terminal links belong to the source workspace. A remote loopback address must never
// accidentally navigate to the same port on this machine, even on an offline retry.
export async function openTerminalLink(chatId: string, raw: string): Promise<void> {
  const chat = activeChat();
  if (!chat || chat.id !== chatId || state.screen !== 'work') return;
  const target = previewUrl(raw);
  if (!target) { notifyError('Only HTTP and HTTPS links without embedded credentials can open here.'); return; }
  const folder = state.snapshot?.folders.find(item => item.id === chat.folderId);
  if (chat.folderId && !folder) { notifyError('This terminal’s folder is unavailable.'); return; }
  const url = new URL(target);
  const scope = state.workspaceScope;
  const current = () => state.workspaceScope === scope && state.screen === 'work' && activeChat()?.id === chatId &&
    (!folder || state.snapshot?.folders.some(f => f.id === folder.id && f.path === folder.path));
  const host = url.hostname.replace(/\.$/, '');
  const forwarded = folder && isRemoteFolderPath(folder.path) && (isLoopbackHost(host) || host.endsWith('.localhost'));
  if (forwarded) {
    const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
    const result = await invoke('remote.forward.list', {folderId: folder.id}).catch(() => undefined);
    if (!current()) return;
    const local = result?.forwards.find(f => f.remotePort === port)?.localPort;
    if (!local || !Number.isInteger(local) || local < 1 || local > 65535) {
      notifyError(`Forward port ${port} for this remote folder before opening the link.`);
      return;
    }
    url.hostname = '127.0.0.1';
    url.port = String(local);
  }
  const browserProfileId = browserScopeProfile(chat);
  const existing = state.tabs.find(t => t.kind === 'browser' && t.url === url.href && t.chatId === chatId && t.browserProfileId === browserProfileId);
  if (existing) { activateTab(existing.id); return; }
  // A forwarded port can be reassigned between sessions. Never restore it as a local address.
  openTab({id:`browser:${forwarded ? 'forward-' : ''}${crypto.randomUUID()}`,kind:'browser',chatId,browserProfileId,url:url.href,title:'Browser'});
}

export function openBrowserTab(url = 'about:blank'): void {
  try { url = browserURL(url); } catch(error) { notifyError(error); return; }
  const existing = url !== 'about:blank' && state.tabs.find(t => t.kind === 'browser' && !t.chatId && t.url === url);
  if (existing) { activateTab(existing.id); return; }
  openTab({id:`browser:${crypto.randomUUID()}`,kind:'browser',browserProfileId:'personal',url,title:'Browser'});
}

/** Persist only the latest validated main-frame URL for an existing browser tab. */
export function updateBrowserTabUrl(id:string,value:string):void {
  let url:string;
  try {url=browserURL(value);} catch {return;}
  const tab=state.tabs.find(candidate=>candidate.id===id);
  if(!tab || tab.kind!=='browser' || tab.url===url)return;
  set({tabs:state.tabs.map(candidate=>candidate.id===id?{...candidate,url}:candidate)});
}

/** Providers live inside Settings; older callers land on that one entry point. */
export function openProvidersTab(): void {
  openAppSettings('providers');
  void loadProviders(true);
}
export function openProjectsScreen(): void { set({ screen: 'projects', revealed: {} }); }
/** #1331: the Pull requests screen, across every folder, or opened on one folder. */
export function openPullsScreen(options: {folderId?: string} = {}): void {
  set({screen: 'pulls', revealed: {}, pullsFolderId: options.folderId, pullsRequest: (state.pullsRequest ?? 0) + 1});
}
/** #1331: the Issues screen, across every folder, or opened on one folder. */
export function openIssuesScreen(options: {folderId?: string} = {}): void {
  set({screen: 'issues', revealed: {}, issuesFolderId: options.folderId, issuesRequest: (state.issuesRequest ?? 0) + 1});
}
export function openAutomationsScreen(): void { openAssistantRoutine(); }
/** Usage (route `usage`): tokens and cost by day, provider, served model and chat, and the rate-limit windows. */
export function openUsageScreen(): void { set({ screen: 'usage', revealed: {} }); }
export function openAssistantRoutine(assistantId?:string): void { set({ screen: 'automations', routineAssistantId:assistantId, revealed: {} }); void loadAutomations(true); }
/** Inbox, Roster, Ledger, Outputs and task threads (#115). Which one is on screen lives in hubStore. */
export function openHubScreen(): void { set({ screen: 'hub', revealed: {} }); }
/** #175: runs of one prompt on several agents, side by side. */
export function openCompareScreen(id: string): void { set({ screen: 'compare', compareId: id, revealed: {} }); }
let automationsRequest = 0;
/** The list stays live through events; this is the first read and the focus refresh. */
export async function loadAutomations(force = false): Promise<void> {
  if (!force && state.automations.phase === 'ready') return;
  const ticket = ++automationsRequest;
  if (!state.automations.value) set({automations: {phase: 'loading'}});
  try { const value = await invoke('automations.list', undefined); if (ticket === automationsRequest) set({automations: {phase: 'ready', value}}); }
  catch (cause) { if (ticket === automationsRequest) set({automations: state.automations.value ? state.automations : {phase: 'error', error: errorText(cause)}}); }
}
export function openAppSettings(section?: SettingsSection): void {
  set({screen:'settings',revealed:{},...(section ? {settingsSection:section} : {})});
}
export function setSettingsSection(settingsSection: SettingsSection): void { if (state.settingsSection !== settingsSection) set({settingsSection, revealed: {}}); }
export function closeSettings(): void { set({ screen: 'work', revealed: {} }); }
export function setInlineFileDiffsVisible(value:boolean):void { void setSetting('chat.inlineDiffs', value); }

function applySettings(values: AppSettings): void {
  const settings = normalizeSettings(values);
  set({settings, showInlineFileDiffs: settings['chat.inlineDiffs']});
  try { localStorage.setItem(SETTINGS_CACHE, JSON.stringify(settings)); } catch { /* the runtime file stays authoritative */ }
}

async function loadSettings(): Promise<void> {
  try {
    const result = await invoke('settings.get', {});
    if (!result?.values) return;
    // One-time move of the old browser-only inline diff choice into the runtime file.
    const legacyOff = settingsCacheMissing && state.settings['chat.inlineDiffs'] === false && result.values['chat.inlineDiffs'];
    settingsCacheMissing = false;
    applySettings(result.values);
    if (legacyOff) void setSetting('chat.inlineDiffs', false);
  } catch { /* cached values keep applying; Settings shows the runtime error on change */ }
}

/** Applies at once, persists through the runtime, and rolls back with a Retry on failure. */
export async function setSetting<K extends SettingKey>(key: K, value: AppSettings[K]): Promise<boolean> {
  const previous = state.settings[key];
  if (previous === value) return true;
  applySettings({...state.settings, [key]: value});
  try {
    const result = await invoke('settings.set', {key, value});
    if (result?.values) applySettings(result.values);
    return true;
  } catch (cause) {
    if (state.settings[key] === value) applySettings({...state.settings, [key]: previous});
    notifyError(cause, () => setSetting(key, value));
    return false;
  }
}

export async function resetSettings(): Promise<void> {
  try { const result = await invoke('settings.reset', {}); if (result?.values) applySettings(result.values); notifySuccess('Settings reset to defaults'); }
  catch (cause) { notifyError(cause, resetSettings); }
}

/** Skills & plugins live inside Settings too, like Providers: route through the same shell (left
 * nav, search) instead of a separate top-level screen. */
export function openPluginsScreen(pluginView:'skills'|'plugins'='skills'): void {
  openAppSettings('plugins');
  set({ pluginView });
  if(pluginView==='skills')void loadSkills(); else void loadPlugins();
}

export function setPluginView(pluginView:'skills'|'plugins'):void {
  set({pluginView});
  if(pluginView==='skills')void loadSkills(); else void loadPlugins();
}

/** The folders the loaded skills list was read for: a folder's own .claude and .agents entries only list for that folder. */
let skillsScope: string | null = null;
let skillsTicket = 0;
export async function loadSkills(force = false, folderPaths?: string[]): Promise<void> {
  const allowedFolders = folderPaths ?? (state.snapshot?.folders ?? []).map(folder => folder.path);
  const scope = allowedFolders.join('\n');
  if (state.skills.phase === 'loading' && scope === skillsScope) return;
  if (!force && state.skills.phase === 'ready' && scope === skillsScope) return;
  skillsScope = scope;
  const ticket = ++skillsTicket;
  set({ skills: { phase: 'loading', value: state.skills.value } });
  try {
    const value = await invoke('plugins.list', { folderPaths: allowedFolders });
    if (ticket === skillsTicket) set({ skills: { phase: 'ready', value } });
  } catch (cause) {
    if (ticket === skillsTicket) set({ skills: { phase: 'error', error: errorText(cause) } });
  }
}

export async function loadPlugins(force=false):Promise<void>{
  if(state.plugins.phase==='loading')return;
  if(!force&&state.plugins.phase==='ready')return;
  set({plugins:{phase:'loading',value:state.plugins.value}});
  try{set({plugins:{phase:'ready',value:await invoke('plugins.inventory',undefined)}});}
  catch(cause){set({plugins:{phase:'error',error:errorText(cause)}});}
}

/** Scope is server-resolved: folderId comes from the active chat's folder, never a raw path. */
export function openMemoryScreen(folderId: string | undefined): void {
  set({ screen: 'memory', memoryFolderId: folderId, memorySearch: '' });
  void loadMemory();
}

let memoryRequest = 0;
export async function loadMemory(): Promise<void> {
  const ticket = ++memoryRequest, folderId = state.memoryFolderId;
  set({ memory: { phase: 'loading' } });
  try {
    const items = await invoke('memory.list', { folderId });
    if (ticket === memoryRequest && folderId === state.memoryFolderId) set({ memory: { phase: 'ready', value: items } });
  } catch (cause) {
    if (ticket === memoryRequest && folderId === state.memoryFolderId) set({ memory: { phase: 'error', error: errorText(cause) } });
  }
}
export function setMemorySearch(query: string): void { set({ memorySearch: query }); }
export async function runMemorySearch(): Promise<void> {
  const query = state.memorySearch.trim();
  if (!query) return loadMemory();
  const ticket = ++memoryRequest, folderId = state.memoryFolderId;
  set({ memory: { phase: 'loading' } });
  try {
    const items = await invoke('memory.search', { folderId, query });
    if (ticket === memoryRequest && folderId === state.memoryFolderId) set({ memory: { phase: 'ready', value: items } });
  } catch (cause) {
    if (ticket === memoryRequest && folderId === state.memoryFolderId) set({ memory: { phase: 'error', error: errorText(cause) } });
  }
}
/** Scope is captured with the form; never substitute a subsequently selected folder. */
export async function saveMemory(input: Commands['memory.add']['input']): Promise<void> {
  await invoke('memory.add', input);
  // Also refreshes from Settings' Memory section, not just the standalone Memory screen, so a
  // future folder-scoped panel embedded there never shows a stale list after adding an entry.
  const onMemoryScreen = state.screen === 'memory' || (state.screen === 'settings' && state.settingsSection === 'memory');
  if (onMemoryScreen && state.memoryFolderId === input.folderId) {
    if (state.memorySearch.trim()) await runMemorySearch(); else await loadMemory();
  }
}

export function dirKey(folderId: string, path: string): string {
  return `${folderId}\u0000${path}`;
}

/** Files tab "Show .git and system files" (WRK-06): persists the choice and relists every loaded directory.
 *  A directory mid-load is not skipped: loadDir joins the in-flight read and lists once more after it, so the
 *  tree never keeps a listing taken under the old setting. */
export function setShowHiddenFiles(on: boolean): void {
  writeShowHiddenFiles(on);
  for (const key of Object.keys(state.files)) {
    const cut = key.indexOf('\u0000');
    if (cut > 0) void loadDir(key.slice(0, cut), key.slice(cut + 1));
  }
}

const dirLoads = new Map<string, Promise<void>>();
const dirReloads = new Set<string>();
/**
 * List one directory. F28: a call that lands while the same listing is in flight (a watcher refresh
 * racing the tree's first load, or an agent writing apps/web/** mid-listing) used to return early and
 * leave the older listing on screen. It now joins the in-flight load and forces one more read after it,
 * so the tree always ends on a listing taken after the latest change.
 */
export function loadDir(folderId: string, path: string): Promise<void> {
  const key = dirKey(folderId, path);
  const running = dirLoads.get(key);
  if (running) { dirReloads.add(key); return running; }
  const task = (async () => {
    do {
      dirReloads.delete(key);
      set({ files: { ...state.files, [key]: { phase: 'loading', value: state.files[key]?.value } } });
      try {
        const entries = await invoke('files.list', { folderId, path: path || undefined, ...(showHiddenFiles() ? {showHidden: true} : {}) });
        set({ files: { ...state.files, [key]: { phase: 'ready', value: entries } } });
      } catch (cause) {
        set({ files: { ...state.files, [key]: { phase: 'error', error: errorText(cause) } } });
      }
    } while (dirReloads.has(key));
  })().finally(() => { dirLoads.delete(key); dirReloads.delete(key); });
  dirLoads.set(key, task);
  return task;
}

async function readFileBody(folderId: string, path: string): Promise<FileBody> {
  const kind = filePresentation(path);
  if (kind === 'quicklook' || kind === 'media' || kind === 'binary' || kind === 'model') return {text: '', truncated: false};
  if (['document','workbook'].includes(filePresentation(path)) && await invoke('files.nativeAvailable',undefined).catch(()=>false)) return {native:true,text:'',truncated:false};
  if (filePresentation(path) === 'document') return {text:'',truncated:false,document:await invoke('files.document',{folderId,path})};
  if (filePresentation(path) === 'workbook') return {text:'',truncated:false,workbook:await invoke('files.workbook',{folderId,path})};
  if (filePresentation(path) === 'image') return {text: '', truncated: false, asset: await invoke('files.asset',{folderId,path})};
  return invoke('files.read',{folderId,path});
}

export async function openFile(folderId: string, path: string, line?: number, options: {preview?: boolean} = {}): Promise<void> {
  const id = `file:${folderId}:${path}`;
  openTab({ id, kind: 'file', folderId, path, line, title: path.split('/').pop() ?? path }, options);
  if (state.fileBodies[id]?.phase === 'ready' || state.fileBodies[id]?.phase === 'loading') return;
  set({ fileBodies: { ...state.fileBodies, [id]: { phase: 'loading' } } });
  try {
    const body = await readFileBody(folderId, path);
    if (!state.tabs.some(tab => tab.id === id)) return;
    // Keep at most one decoded-image payload cached; inactive image tabs reload on demand.
    const bodies = body.asset || body.document || body.workbook ? Object.fromEntries(Object.entries(state.fileBodies).filter(([key,value]) => key === id || !(value.value?.asset || value.value?.document || value.value?.workbook))) : state.fileBodies;
    set({
      fileBodies: {
        ...bodies,
        [id]: { phase: 'ready', value: body },
      },
    });
  } catch (cause) {
    if (state.tabs.some(tab => tab.id === id)) set({
      fileBodies: { ...state.fileBodies, [id]: { phase: 'error', error: errorText(cause) } },
    });
  }
}

/** Forces a re-read of an open file's body, bypassing the "already ready" cache short-circuit `openFile` uses.
 * Called after a save (files.write) so the cached preview reflects what is now on disk. */
export async function refreshFileBody(folderId: string, path: string, options: {keepOnError?: boolean} = {}): Promise<void> {
  const id = `file:${folderId}:${path}`;
  if (!state.tabs.some(tab => tab.id === id)) return;
  try {
    const body = await readFileBody(folderId, path);
    if (state.tabs.some(tab => tab.id === id)) set({fileBodies: {...state.fileBodies, [id]: {phase: 'ready', value: body}}});
  } catch (cause) {
    // #829: a live office preview keeps what it showed and reports the failure itself.
    if (options.keepOnError) throw cause;
    if (state.tabs.some(tab => tab.id === id)) set({fileBodies: {...state.fileBodies, [id]: {phase: 'error', error: errorText(cause)}}});
  }
}

const gitChangesRetry = new Map<string, ReturnType<typeof setTimeout>>();
const gitChangesRetryCount = new Map<string, number>();
/** A handful of quick retries covers a transient timeout or a busy Git lock; a folder that keeps
 * failing past that has a real, standing problem and should just show the error until the user acts. */
const GIT_CHANGES_MAX_RETRIES = 5;
/** Errors no retry can fix: not a repository, the folder is gone, or Git is not installed. */
function isStandingGitError(cause: unknown): boolean {
  if (isNotGitRepository(cause)) return true;
  const text = cause instanceof Error ? cause.message : String(cause ?? '');
  return /ENOENT|no such file|cannot find the path|spawn git|git: command not found|git not found|Folder does not exist|Unknown folder/i.test(text);
}
function gitFolderKnown(folderId: string): boolean {
  if (state.tabs.some(tab => tab.folderId === folderId)) return true;
  const folders = state.snapshot?.folders;
  return !folders || folders.some(folder => folder.id === folderId);
}
const gitChangesInFlight = new Set<string>();
export async function loadGitChanges(folderId: string): Promise<void> {
  const previous = state.gitChanges[folderId];
  if (previous?.phase === 'loading' || gitChangesInFlight.has(folderId)) return;
  clearTimeout(gitChangesRetry.get(folderId));
  gitChangesRetry.delete(folderId);
  gitChangesInFlight.add(folderId);
  // A background refresh of a list that is already on screen changes nothing visible, so it does not flip to 'loading' and back (#356).
  if (previous?.phase !== 'ready') set({ gitChanges: { ...state.gitChanges, [folderId]: { phase: 'loading', value: previous?.value } } });
  try {
    const changes = await invoke('git.changes', { folderId });
    gitChangesRetryCount.delete(folderId);
    const now = state.gitChanges[folderId];
    if (now?.phase === 'ready' && JSON.stringify(now.value) === JSON.stringify(changes)) return;
    set({ gitChanges: { ...state.gitChanges, [folderId]: { phase: 'ready', value: changes } } });
  } catch (cause) {
    // Mid-run reads can hit a transient timeout or a busy Git lock (the review host and the status
    // queue both spawn `git`, and heavy edit activity can starve either one): keep the last good list
    // on screen instead of blanking it to "Unavailable", and retry shortly so it self-heals without
    // the user noticing. A folder that isn't a repository (or has no Git at all) never recovers, so
    // it isn't retried; anything else gets a few quick attempts before settling on the error.
    set({
      gitChanges: { ...state.gitChanges, [folderId]: { phase: 'error', error: errorText(cause), value: previous?.value } },
    });
    const tries = gitChangesRetryCount.get(folderId) ?? 0;
    if (!isStandingGitError(cause) && tries < GIT_CHANGES_MAX_RETRIES) {
      gitChangesRetryCount.set(folderId, tries + 1);
      gitChangesRetry.set(folderId, setTimeout(() => {
        gitChangesRetry.delete(folderId);
        // A folder removed while a retry was pending is not polled again (and not re-added to gitChanges).
        if (!gitFolderKnown(folderId)) { gitChangesRetryCount.delete(folderId); return; }
        void loadGitChanges(folderId);
      }, 2500));
    } else {
      gitChangesRetryCount.delete(folderId);
    }
  } finally {
    gitChangesInFlight.delete(folderId);
  }
}

export async function openDiff(folderId: string, path: string, reviewBaseline: ReviewBaseline = reviewBaselineFor(folderId)): Promise<void> {
  const id = `diff:${folderId}:${path}`;
  openTab({ id, kind: 'diff', folderId, path, reviewBaseline, title: `Diff: ${path.split('/').pop() ?? path}` });
  set({ diffs: { ...state.diffs, [id]: { phase: 'loading' } } });
  try {
    const diff = await invoke('git.diff', { folderId, path });
    if (!state.tabs.some(tab=>tab.id===id)) return;
    set({
      diffs: {
        ...state.diffs,
        [id]: {
          phase: 'ready',
          value: { before: diff.before, after: diff.after, truncated: diff.truncated },
        },
      },
    });
  } catch (cause) {
    if (state.tabs.some(tab=>tab.id===id)) set({ diffs: { ...state.diffs, [id]: { phase: 'error', error: errorText(cause) } } });
  }
}

// Coalesce changes while a resource read is in flight. No polling loop, and
// inactive tabs retain only their reference so reopening fetches current data.
const refreshing = new Set<string>();
const refreshAgain = new Set<string>();
let watchedSignature = '';
function syncResourceWatches(): void {
  const folderIds = [...new Set(state.tabs.map(t=>t.folderId).filter((id): id is string=>Boolean(id)))].sort();
  const signature = folderIds.join(',');
  if (signature === watchedSignature) return;
  watchedSignature = signature;
  void invoke('workspace.watch', {folderIds}).catch(cause=>{watchedSignature='';notifyError(cause);});
}

const agentEditRefresh = new Map<string, ReturnType<typeof setTimeout>>();
/**
 * F28: the agent's own file edits refresh the open resources of its folder even when the file watcher
 * is unavailable, failed, or coalesced the burst away (belt and braces with workspaceChanged).
 */
function refreshAfterAgentEdits(chatId: string, items: readonly TimelineItem[]): void {
  if (!items.some(item => item.kind === 'tool' && item.status === 'completed' && (item.data?.type === 'fileChange' || item.data?.type === 'commandExecution'))) return;
  const folderId = state.snapshot?.chats.find(chat => chat.id === chatId)?.folderId;
  if (!folderId || !state.tabs.some(tab => tab.folderId === folderId)) return;
  clearTimeout(agentEditRefresh.get(folderId));
  agentEditRefresh.set(folderId, setTimeout(() => { agentEditRefresh.delete(folderId); void refreshResources(folderId); }, 250));
}

export async function refreshResources(folderId: string): Promise<void> {
  if (!state.tabs.some(tab=>tab.folderId===folderId)) return;
  if (refreshing.has(folderId)) { refreshAgain.add(folderId); return; }
  refreshing.add(folderId);
  try {
    do {
      refreshAgain.delete(folderId);
      const active = state.tabs.find(tab=>tab.id===state.activeTabId && tab.folderId===folderId);
      const tabIds = new Set(state.tabs.filter(tab=>tab.folderId===folderId).map(tab=>tab.id));
      const fileBodies = Object.fromEntries(Object.entries(state.fileBodies).filter(([id])=>!tabIds.has(id)||id===active?.id));
      const diffs = Object.fromEntries(Object.entries(state.diffs).filter(([id])=>!tabIds.has(id)||id===active?.id));
      const files = active?.kind === 'files' ? state.files : Object.fromEntries(Object.entries(state.files).filter(([key])=>!key.startsWith(folderId+'\0')));
      const {[folderId]: stale, ...otherGitChanges} = state.gitChanges;
      set({fileBodies,diffs,files,gitChanges:active?.kind==='files'?state.gitChanges:otherGitChanges});
      if (!active) continue;
      if(active.kind==='changes'||active.kind==='git'){await loadGitChanges(folderId);continue;}
      if (active.kind === 'files') { const paths=[...new Set(['',...Object.keys(files).filter(key=>key.startsWith(folderId+'\0')).map(key=>key.slice(folderId.length+1))])].slice(0,64); await Promise.all([...paths.map(path=>loadDir(folderId,path)),loadGitChanges(folderId)]); continue; }
      // Views that read Git themselves (history, PR, conflicts, …) refresh on workspaceChanged; only file/diff bodies reload here.
      if (active.kind !== 'file' && active.kind !== 'diff') continue;
      try {
        if (active.kind === 'file') {
          const value = await readFileBody(folderId,active.path!);
          if (state.tabs.some(tab=>tab.id===active.id)) set({fileBodies:{...state.fileBodies,[active.id]:{phase:'ready',value}}});
        } else {
          const value = await invoke('git.diff',{folderId,path:active.path!});
          if (state.tabs.some(tab=>tab.id===active.id)) set({diffs:{...state.diffs,[active.id]:{phase:'ready',value}}});
        }
      } catch(cause) {
        // #829: an office document or PDF caught mid-save keeps its last preview; the settled save redraws it.
        const shown = state.fileBodies[active.id]?.value;
        if (active.kind === 'file' && (shown?.document || shown?.workbook)) continue;
        if (state.tabs.some(tab=>tab.id===active.id)) {
          const key = active.kind === 'file' ? 'fileBodies' : 'diffs';
          set({[key]:{...state[key],[active.id]:{phase:'error',error:errorText(cause)}}});
        }
      }
    } while (refreshAgain.has(folderId));
  } finally { refreshing.delete(folderId); refreshAgain.delete(folderId); }
}

// ---------------------------------------------------------------------------
// Providers

/** New models on an account (a ChatGPT plan gaining a model, a gateway catalog changing) appear without a relaunch:
 *  the list is re-read quietly, with no loading state, when the window regains focus (at most once a minute) and
 *  whenever the model picker opens. The runtime memoises the scan on the files it read, so an unchanged list is cheap. */
let lastQuietRefresh = 0;
export async function refreshProvidersQuietly(minIntervalMs = 60_000): Promise<void> {
  if (state.providers.phase !== 'ready' || Date.now() - lastQuietRefresh < minIntervalMs) return;
  lastQuietRefresh = Date.now();
  try {
    const providers = await invoke('providers.list', undefined);
    if (JSON.stringify(providers) !== JSON.stringify(state.providers.phase === 'ready' ? state.providers.value : null)) set({ providers: { phase: 'ready', value: providers } });
  } catch { /* keep the list we have */ }
}
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('focus', () => { void refreshProvidersQuietly(); });

export async function loadProviders(force = false, rescan = false): Promise<void> {
  if (state.providers.phase === 'loading') return;
  if (!force && state.providers.phase === 'ready') return;
  set({ providers: { phase: 'loading', value: state.providers.value } });
  try {
    const providers = await invoke('providers.list', rescan ? { rescan: true } : undefined);
    set({ providers: { phase: 'ready', value: providers } });
  } catch (cause) {
    set({ providers: { phase: 'error', error: errorText(cause) } });
  }
}

/** R9: the runtime pushes a fresh provider list at launch, on focus and after a sign-in file changes. */
export function applyProviders(providers: ProviderInfo[]): void {
  if (!Array.isArray(providers)) return;
  set({ providers: { phase: 'ready', value: providers } });
}

export async function revealProvider(id: string): Promise<void> {
  try {
    const { identity } = await invoke('providers.reveal', { id });
    if (!identity) {
      pushNotice('Provider identity is unavailable.', {kind:'error'});
      return;
    }
    set({ revealed: { ...state.revealed, [id]: identity } });
  } catch (cause) {
    notifyError(cause);
  }
}

export function remaskProvider(id: string): void {
  if (!(id in state.revealed)) return;
  const { [id]: _gone, ...rest } = state.revealed;
  set({ revealed: rest });
}

// ---------------------------------------------------------------------------
// Layout

export function setNavWidth(width: number): void {
  const navWidth = clampNav(width);
  if (navWidth === state.navWidth) return;
  set({ navWidth });
}

export function persistNavWidth(): void {
  localStorage.setItem(NAV_KEY, String(state.navWidth));
}

/** Hiding navigation preserves its width, selection and draft state. `persist:false` is the narrow-window
 *  auto-collapse (UX-13): it never overwrites the user's own choice for wide windows. */
export function setNavHidden(hidden:boolean,options:{persist?:boolean}={}):void {
 set({navHidden:hidden});
 if(options.persist===false)return;
 try{localStorage.setItem('muster.navHidden',String(hidden));}catch{}
}

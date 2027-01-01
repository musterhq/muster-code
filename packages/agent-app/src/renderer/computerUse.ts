/** Computer-use PiP model: live frames, placement, freshness and the right-pane viewer. The pure helpers are tested
 * directly; the small store below holds only per-window UI state and the latest frame per chat. */
import {useSyncExternalStore} from 'react';
import type {TimelineItem} from '../shared/protocol.ts';
import type {ComputerControlOwner, ComputerFrame} from '../shared/domains/computer-protocol.ts';
import {computerAction, computerUseTarget, type ComputerTarget} from '../shared/computer-use.ts';
import {agentBrowserOwner, browserScopeProfile} from '../shared/browser-protocol.ts';
import {subscribe} from './bridge.ts';
import type {DeviceSession} from '../shared/device-protocol.ts';
import {orderByRaise, raiseKey} from './pipLayout.ts';

export type Corner = 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left';
export const PIP_MIN = 220, PIP_MAX = 480, PIP_DEFAULT = 300;
/** Cards in the PiP stack: one per app, window or page the agent used lately (Codex). */
export const PIP_STACK_MAX = 4;
/** CUA-09: a frame older than this is stale; older than the second, the feed is disconnected. */
export const STALE_MS = 2000, DISCONNECTED_MS = 10_000;
/** A session is live while the run is going and it acted this recently (browser frames are pumped about once a second
 * after each action); a run that moves on to unrelated work leaves it behind. */
export const LIVE_MS = 60_000;
/** A session that ended shows an "Ended" PiP with its last picture for this long, then the PiP is removed. */
export const ENDED_LINGER_MS = 6000;
export interface ToolShot {id?: string; dataUrl?: string; mime?: string; width?: number; height?: number; bytes?: number}
/** What the PiP shows: a pushed browser frame or the newest computer-use screenshot in the transcript. */
export interface PipSource {
  /** 'device' (#363): a live simulator or emulator session; `deviceId` names it and the card shows its live feed. */
  chatId: string; target: ComputerTarget | 'device'; deviceId?: string; deviceState?: 'starting' | 'live' | 'reconnecting' | 'error'; app: string; label: string; at: number;
  image?: ToolShot; url?: string; owner?: string; profileId?: string; itemId?: string; running?: boolean; failed?: string;
}
export interface PipPlacement {corner: Corner; width: number}

export const clampPipWidth = (width: number) => Math.round(Math.min(PIP_MAX, Math.max(PIP_MIN, Number.isFinite(width) ? width : PIP_DEFAULT)));
/** The corner nearest a dropped PiP's centre, within the conversation rectangle. */
export function snapCorner(center: {x: number; y: number}, area: {left: number; top: number; width: number; height: number}): Corner {
  const right = center.x >= area.left + area.width / 2, bottom = center.y >= area.top + area.height / 2;
  return `${bottom ? 'bottom' : 'top'}-${right ? 'right' : 'left'}`;
}
/** Where the PiP sits (fixed-position CSS) for a corner of the conversation area. */
export function cornerPosition(corner: Corner, area: {left: number; top: number; width: number; height: number}, size: {width: number; height: number}, inset: {top: number; right: number; bottom: number; left: number}) {
  const x = corner.endsWith('right') ? area.left + area.width - inset.right - size.width : area.left + inset.left;
  const y = corner.startsWith('bottom') ? area.top + area.height - inset.bottom - size.height : area.top + inset.top;
  return {x: Math.max(area.left, Math.round(x)), y: Math.max(area.top, Math.round(y))};
}
export interface Box {left: number; top: number; right: number; bottom: number; width: number; height: number}
/** Stack metrics: gap under the summary card, inset from the conversation edge, how far each older card peeks. */
export const STACK_GAP = 10, STACK_EDGE = 14, STACK_PEEK = 14, STACK_WIDTH = 280;
/** The stack's cards are 16:10; each older card peeks above the one in front of it. */
export const stackHeight = (width: number, count: number) => Math.round(width * 0.625) + STACK_PEEK * Math.max(0, Math.min(count, PIP_STACK_MAX) - 1);
export const stackWidth = (card: Box | undefined) => Math.round(Math.min(320, Math.max(PIP_MIN, card?.width ?? STACK_WIDTH)));
/** Codex: the stack floats at the conversation's right, just under the summary card; beside the card when
 * there is no room under it, and under the chat header (where the card would be) when the card is hidden.
 * `right` is the CSS distance from the viewport's right edge. */
export function stackAnchor(center: Box | undefined, card: Box | undefined, vars: {top: number; bottom: number}, size: {width: number; height: number}, viewportWidth: number): {right: number; top: number} {
  if (!center) return {right: STACK_EDGE, top: 56};
  const floor = center.bottom - vars.bottom;
  let right: number, top: number;
  if (card) {
    const below = card.bottom + STACK_GAP;
    if (below + size.height <= floor) { right = viewportWidth - card.right; top = below; }
    else { right = viewportWidth - card.left + STACK_GAP; top = card.top; }
  } else { right = viewportWidth - center.right + STACK_EDGE; top = center.top + vars.top; }
  return {right: Math.max(0, Math.round(right)), top: Math.round(Math.max(center.top, top))};
}
export type Freshness = 'live' | 'stale' | 'disconnected' | 'ended';
export function frameFreshness(ageMs: number, running: boolean): Freshness {
  if (!running) return 'ended';
  return ageMs < STALE_MS ? 'live' : ageMs < DISCONNECTED_MS ? 'stale' : 'disconnected';
}
export function formatAge(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return s < 1 ? 'now' : s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : `${Math.floor(s / 3600)}h ago`;
}
const shots = (data: Record<string, unknown> | undefined): ToolShot[] => Array.isArray(data?.images) ? (data!.images as unknown[]).filter((image): image is ToolShot => !!image && typeof image === 'object' && (typeof (image as ToolShot).id === 'string' || typeof (image as ToolShot).dataUrl === 'string')) : [];
export const toolShots = shots;
const errorText = (data: Record<string, unknown> | undefined): string => {
  const raw = data?.error;
  if (typeof raw !== 'string') return '';
  try { const parsed = JSON.parse(raw); return typeof parsed === 'string' ? parsed : typeof parsed?.message === 'string' ? parsed.message : raw; } catch { return raw; }
};
/** The newest computer-use step of a transcript, carrying the newest screenshot seen at or before it. Bounded scan. */
export function latestComputerShot(items: readonly TimelineItem[], limit = 400): PipSource | undefined {
  let step: PipSource | undefined;
  for (let index = items.length - 1, seen = 0; index >= 0 && seen < limit; index--, seen++) {
    const item = items[index]!;
    if (item.kind !== 'tool') continue;
    const target = computerUseTarget(item.data);
    if (!target) continue;
    const images = shots(item.data), at = Date.parse(item.createdAt) || 0;
    if (!step) {
      const action = computerAction(item.data)!;
      step = {chatId: item.chatId, target, app: action.app, label: item.status === 'running' ? `${action.runningVerb}${action.label.slice(action.verb.length)}` : action.label, at, itemId: item.id, running: item.status === 'running', ...(item.status === 'failed' ? {failed: errorText(item.data) || 'The last step failed.'} : {}), ...(action.url ? {url: action.url} : {})};
    }
    if (images.length) { step.image = images.at(-1); if (!step.app) step.app = computerAction(item.data)?.app ?? ''; return step; }
  }
  return step;
}
/** Newest of a pushed browser frame and the transcript's computer-use step. */
export function pickSource(frame: PipSource | undefined, shot: PipSource | undefined): PipSource | undefined {
  if (!frame) return shot; if (!shot) return frame;
  // A transcript step newer than the last frame still wins its label, but keeps the fresher picture.
  return shot.at > frame.at ? {...shot, image: shot.image ?? frame.image, owner: frame.owner, profileId: frame.profileId, url: shot.url ?? frame.url} : frame;
}
/** Which card a source belongs to: a browser page by host, a desktop app by name. */
export function sourceKey(source: Pick<PipSource, 'target' | 'app' | 'url'> & {deviceId?: string}): string {
  if (source.target === 'device') return `device:${source.deviceId ?? source.app}`;
  if (source.target === 'browser') return `browser:${source.url ? hostOf(source.url) : (source.app || 'browser').toLowerCase()}`;
  return `app:${(source.app || 'screen').toLowerCase()}`;
}
/** The chat's recently used apps and pages, newest first, each with its own newest step and screenshot.
 * Browser steps without a URL belong to the page the last navigation opened. Bounded scan of the tail. */
export function recentComputerSources(items: readonly TimelineItem[], limit = 400, max = PIP_STACK_MAX): PipSource[] {
  const byKey = new Map<string, PipSource>();
  let page = '';
  for (let index = Math.max(0, items.length - limit); index < items.length; index++) {
    const item = items[index]!;
    if (item.kind !== 'tool') continue;
    const action = computerAction(item.data);
    if (!action) continue;
    if (action.target === 'browser' && action.url) page = action.url;
    const url = action.url || (action.target === 'browser' ? page : '');
    const running = item.status === 'running';
    const step: PipSource = {chatId: item.chatId, target: action.target, app: action.app, label: running ? `${action.runningVerb}${action.label.slice(action.verb.length)}` : action.label, at: Date.parse(item.createdAt) || 0, itemId: item.id, running, ...(item.status === 'failed' ? {failed: errorText(item.data) || 'The last step failed.'} : {}), ...(url ? {url} : {})};
    const key = sourceKey(step), prior = byKey.get(key), image = shots(item.data).at(-1) ?? prior?.image;
    byKey.delete(key);
    byKey.set(key, {...step, ...(image ? {image} : {})});
  }
  return [...byKey.values()].sort((a, b) => b.at - a.at).slice(0, max);
}
/** Pushed browser frames and transcript steps, one card per source (pickSource per match), newest first. */
export function mergeSources(frames: readonly PipSource[], steps: readonly PipSource[], max = PIP_STACK_MAX): PipSource[] {
  const byKey = new Map<string, PipSource>();
  for (const step of steps) byKey.set(sourceKey(step), step);
  for (const frame of frames) { const key = sourceKey(frame); byKey.set(key, pickSource(frame, byKey.get(key))!); }
  return [...byKey.values()].sort((a, b) => b.at - a.at).slice(0, max);
}
/** One PiP card per session: the chat plus the app or page. The key the z-order is kept under. */
export const sessionKey = (source: Pick<PipSource, 'chatId' | 'target' | 'app' | 'url'> & {deviceId?: string}): string => `${source.chatId}|${sourceKey(source)}`;
/** The right-sidebar tab a session opens as: the agent's real browser tab when it has one, else a live-view tab. */
export function sessionTabId(source: Pick<PipSource, 'chatId' | 'target' | 'app' | 'url' | 'owner' | 'profileId'> & {deviceId?: string}): string {
  if (source.target === 'device') return `device:${source.deviceId ?? ''}`;
  if (source.target === 'browser' && source.owner && source.profileId) return source.owner;
  return liveViewTabId(source);
}
/** The picture-only live-view tab of a session (a desktop app, or a browser session not yet bound to its tab). */
export const liveViewTabId = (source: Pick<PipSource, 'chatId' | 'target' | 'app' | 'url'>): string => `live:${source.chatId}:${sourceKey(source).replace(/[^a-zA-Z0-9_.:-]+/g, '-')}`;
export interface AgentBrowserBinding {owner: string; profileId: string}
/** #423: which browser tab the chat's agent drives. Main announces it (computerBrowserOpened, on every browser call);
 * before that reaches this window (a reload, a chat opened mid-run) it is the chat's own agent tab, which main names the
 * same way. Never undefined for a known chat, so a browser session always opens its live tab, not a picture placeholder. */
export function agentBrowserBinding(chatId: string, chat: {folderId?: string | null; projectId?: string | null} | undefined, announced?: {owner: string; profileId: string}): AgentBrowserBinding | undefined {
  if (announced?.owner && announced.profileId) return {owner: announced.owner, profileId: announced.profileId};
  return chat ? {owner: agentBrowserOwner(chatId), profileId: browserScopeProfile(chat)} : undefined;
}
/** Transcript browser steps carry no tab. The newest browser session is the page the agent's tab shows now: bind it to
 * that tab so the PiP and the sidebar open the live page. Older pages keep their last picture. */
export function bindAgentBrowser(sources: readonly PipSource[], binding: AgentBrowserBinding | undefined): PipSource[] {
  const newest = sources.reduce<PipSource | undefined>((best, source) => source.target === 'browser' && (!best || source.at > best.at) ? source : best, undefined);
  if (!binding || !newest || (newest.owner && newest.profileId)) return [...sources];
  return sources.map(source => source === newest ? {...source, owner: binding.owner, profileId: binding.profileId} : source);
}
/** Cards in front-to-back order: sessions the user raised first (latest raise in front), the rest by recency. */
export const orderPipSources = (sources: readonly PipSource[], raised: readonly string[]): PipSource[] => orderByRaise(sources, sessionKey, raised);
/** #1315: the order the card elements are rendered in is the order the sessions first appeared, not recency. A frame that brings
 * an app to the front only restyles the cards (depth and z-index); moving their elements would drop a drag's pointer capture.
 * `seen` (session key → first-seen rank) is updated: new keys go last, keys no longer shown are forgotten. */
export function firstSeenOrder<T>(items: readonly T[], keyOf: (item: T) => string, seen: Map<string, number>): T[] {
  const keys = new Set(items.map(keyOf));
  for (const key of [...seen.keys()]) if (!keys.has(key)) seen.delete(key);
  let next = seen.size ? Math.max(...seen.values()) + 1 : 0;
  for (const key of keys) if (!seen.has(key)) seen.set(key, next++);
  return [...items].sort((a, b) => seen.get(keyOf(a))! - seen.get(keyOf(b))!);
}
/** A session is shown in exactly one place: while its tab is the visible one in the sidebar, its PiP card steps aside. */
export const dockedSessions = (sources: readonly PipSource[], visibleTabId: string | null | undefined): Set<string> =>
  new Set(visibleTabId ? sources.filter(source => sessionTabId(source) === visibleTabId).map(sessionKey) : []);
export type PipPhase = 'live' | 'ended' | 'gone';
/** Whether a session still has a PiP. Only a live agent browser or computer-use session does (the chat is running and the
 * session acted within LIVE_MS; a step stuck "running" from long ago does not keep it alive); when it ends it lingers as "Ended" for ENDED_LINGER_MS and goes.
 * `runEndedAt` is when this window saw the run stop; a chat opened later has none, so past sessions never get a PiP. */
export function pipPhase(source: PipSource | undefined, running: boolean, now: number, runEndedAt = 0): PipPhase {
  if (!source) return 'gone';
  const liveUntil = source.at + LIVE_MS;
  if (running && now < liveUntil) return 'live';
  // Only a session that was still live when the run stopped lingers; one that had gone quiet long before is already past.
  const endedAt = running ? liveUntil : runEndedAt > 0 && runEndedAt < liveUntil ? Math.max(source.at, runEndedAt) : source.at;
  return now - endedAt < ENDED_LINGER_MS ? 'ended' : 'gone';
}
export const pipShouldShow = (source: PipSource | undefined, running: boolean, now: number, runEndedAt = 0): boolean => pipPhase(source, running, now, runEndedAt) !== 'gone';
/** A device session as a PiP source (#363): shown in the chat that opened it, or in any chat when the user opened it. */
export function deviceSources(sessions: readonly DeviceSession[], chatId: string | null): PipSource[] {
  if (!chatId) return [];
  return sessions.filter(session => !session.chatId || session.chatId === chatId).map(session => ({chatId, target: 'device' as const, deviceId: session.deviceId, deviceState: session.state, app: session.name,
    label: session.chatId ? (session.control === 'user' ? 'You have control' : 'Agent is using this device') : 'Live device', at: session.openedAt, running: true}));
}
export function frameSource(frame: ComputerFrame): PipSource {
  return {chatId: frame.chatId, target: 'browser', app: frame.title || hostOf(frame.url), label: frame.action ?? (frame.title || hostOf(frame.url)), at: frame.at, image: {dataUrl: frame.dataUrl, width: frame.width, height: frame.height, mime: 'image/jpeg'}, url: frame.url, owner: frame.owner, profileId: frame.profileId};
}
export const hostOf = (url: string) => { try { return new URL(url).host || url; } catch { return url; } };

// --- Per-window store -------------------------------------------------------
const PLACEMENT_KEY = 'muster.computerPip';
interface ComputerUiState {
  inlineSession?: string;
  floatingSession?: string;
  dropPoint?: {x:number;y:number};
  frames: Record<string, PipSource>;
  /** chatId → the last few distinct pages the agent's browser pushed frames for, newest first. */
  recentFrames: Record<string, PipSource[]>;
  control: Record<string, ComputerControlOwner>;
  placement: PipPlacement;
  minimized: boolean;
  /** Session keys the user raised, most recent first: the PiP z-order. */
  raised: string[];
  /** Screenshot tabs (tab id → the step and picture they show); live-view tabs read the chat's live sources instead. */
  snapshots: Record<string, PipSource>;
  /** chatId → the newest agent browser tab main opened for it. */
  browsers: Record<string, {owner: string; profileId: string; url: string}>;
}
function loadPlacement(): PipPlacement {
  try {
    const value = JSON.parse(localStorage.getItem(PLACEMENT_KEY) ?? 'null');
    if (value && ['top-right', 'top-left', 'bottom-right', 'bottom-left'].includes(value.corner)) return {corner: value.corner, width: clampPipWidth(value.width)};
  } catch {}
  return {corner: 'top-right', width: PIP_DEFAULT};
}
let ui: ComputerUiState = {frames: {}, recentFrames: {}, control: {}, placement: typeof localStorage === 'undefined' ? {corner: 'top-right', width: PIP_DEFAULT} : loadPlacement(), minimized: false, raised: [], snapshots: {}, browsers: {}};
const listeners = new Set<() => void>();
function set(patch: Partial<ComputerUiState>): void { ui = {...ui, ...patch}; for (const listener of listeners) listener(); }
export function computerUi(): ComputerUiState { return ui; }
export function useComputerUi(): ComputerUiState { return useSyncExternalStore(subscribeUi, computerUi); }
function subscribeUi(listener: () => void): () => void { listeners.add(listener); return () => listeners.delete(listener); }

export function setPlacement(placement: Partial<PipPlacement>): void {
  const next = {...ui.placement, ...placement, width: clampPipWidth(placement.width ?? ui.placement.width)};
  set({placement: next});
  try { localStorage.setItem(PLACEMENT_KEY, JSON.stringify(next)); } catch {}
}
export function inlineVisibility(key:string,visible:boolean):void {
  if(visible && ui.inlineSession!==key)set({inlineSession:key});
  if(!visible && ui.inlineSession===key)set({inlineSession:undefined});
}
export const floatSession=(key?:string,dropPoint?:{x:number;y:number})=>set({floatingSession:key,dropPoint,minimized:false});
export const clearDropPoint=()=>set({dropPoint:undefined});
export const setMinimized = (minimized: boolean) => set({minimized});
/** Click on a back card: it comes to the front and the one that was in front goes behind. */
export const raiseSession = (key: string) => set({raised: raiseKey(ui.raised, key)});
export const setSnapshot = (tabId: string, source: PipSource) => set({snapshots: bounded({...ui.snapshots, [tabId]: source}, 24)});
export function applyComputerEvent(event: {type: string; [key: string]: unknown}): void {
  if (event.type === 'computerFrame') {
    const frame = event.frame as ComputerFrame;
    const source = frameSource(frame), key = sourceKey(source);
    const frames = {...ui.frames, [frame.chatId]: source};
    const ids = Object.keys(frames).filter(id => id !== frame.chatId);
    if (ids.length >= 16) delete frames[ids.sort((a, b) => frames[a]!.at - frames[b]!.at)[0]!];
    const recentFrames = {...ui.recentFrames, [frame.chatId]: [source, ...(ui.recentFrames[frame.chatId] ?? []).filter(prior => sourceKey(prior) !== key)].slice(0, PIP_STACK_MAX)};
    for (const id of Object.keys(recentFrames)) if (!frames[id]) delete recentFrames[id];
    set({frames, recentFrames});
  } else if (event.type === 'computerControl') set({control: bounded({...ui.control, [String(event.chatId)]: event.owner as ComputerControlOwner})});
  else if (event.type === 'computerBrowserOpened') set({browsers: bounded({...ui.browsers, [String(event.chatId)]: {owner: String(event.owner), profileId: String(event.profileId), url: String(event.url)}})});
}
/** Keeps a per-chat record from growing without bound over a long session; oldest entry dropped first. */
function bounded<T>(record: Record<string, T>, limit = 64): Record<string, T> {
  const keys = Object.keys(record);
  if (keys.length <= limit) return record;
  const next = {...record};
  for (const key of keys.slice(0, keys.length - limit)) delete next[key];
  return next;
}
let wired = 0, unsubscribe: (() => void) | undefined;
/** Components call this in an effect; one bridge subscription serves every consumer. */
export function wireComputerEvents(onEvent?: (event: {type: string; [key: string]: unknown}) => void): () => void {
  if (!wired++) unsubscribe = subscribe(event => { applyComputerEvent(event as {type: string}); onEvent?.(event as {type: string}); });
  return () => { if (!--wired) { unsubscribe?.(); unsubscribe = undefined; } };
}

// --- Full-resolution screenshots ---------------------------------------------
const IMAGE_CACHE_LIMIT = 24;
const imageCache = new Map<string, Promise<string>>();
/** The data URL of a tool screenshot: inline when the runtime kept it inline, else fetched once by id and cached. */
export function toolImageUrl(shot: ToolShot | undefined, load: (id: string) => Promise<{dataUrl: string}>): Promise<string> {
  if (!shot) return Promise.reject(new Error('No screenshot.'));
  if (shot.dataUrl) return Promise.resolve(shot.dataUrl);
  const id = shot.id;
  if (!id) return Promise.reject(new Error('No screenshot.'));
  let pending = imageCache.get(id);
  if (!pending) {
    pending = load(id).then(image => image.dataUrl);
    pending.catch(() => imageCache.delete(id));
    if (imageCache.size >= IMAGE_CACHE_LIMIT) imageCache.delete(imageCache.keys().next().value!);
    imageCache.set(id, pending);
  }
  return pending;
}
/** File name for an exported screenshot: app or host, action and time. */
export function screenshotName(source: Pick<PipSource, 'app' | 'label' | 'at'>, mime = 'image/png'): string {
  const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : mime === 'image/gif' ? 'gif' : 'png';
  const slug = (text: string) => text.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').toLowerCase().slice(0, 40);
  const stamp = new Date(source.at || Date.now()).toISOString().replace(/[:.]/g, '-').slice(0, 19);
  return [slug(source.app) || 'screen', slug(source.label), stamp].filter(Boolean).join('-') + '.' + ext;
}

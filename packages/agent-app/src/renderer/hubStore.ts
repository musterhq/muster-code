/**
 * Paperclip-in-Muster data for the renderer (#115): one cached workspace snapshot, the hub route (Inbox, Roster, an
 * agent, Ledger, Outputs, a task thread) and the sidebar Inbox badge. The only interval is the badge's 60 s safety net (badgePoll.ts, off while the window is idle): the runtime owns the live
 * channel (Paperclip's WebSocket, or Muster's own projectChanged / mailboxChanged events) and a hidden window defers
 * every refetch until it is shown again.
 *
 * Everything goes through `invoke` and `subscribe` (the command protocol), never Electron APIs, so the same code can talk
 * to a remote Muster Server later.
 */
import { useEffect, useSyncExternalStore } from 'react';
import type { AgentEvent } from '../shared/protocol';
import { startBadgePoll } from './badgePoll';
import type { WorkspaceBadge, WorkspaceSnapshot } from '../shared/domains/paperclip-protocol';
import { invoke, subscribe } from './bridge';
import { openHubScreen } from './store';

export type HubPage = 'mywork' | 'inbox' | 'ledger' | 'agent' | 'task' | 'project' | 'dashboard' | 'tasks' | 'roster' | 'outputs' | 'run';
export interface HubRoute { requestId?:string; page: HubPage; arg: string | null; from: HubPage | null; fromArg: string | null }

// --- route ---------------------------------------------------------------------------------------------------------
let route: HubRoute = { page: 'inbox', arg: null, from: null, fromArg: null };
const routeListeners = new Set<() => void>();
/** `from`: where the page was opened from when that is not the current hub page (a project's page on the Projects
 *  screen), so the breadcrumb leads back there. */
export function openHub(page: HubPage, arg: string | null = null, from?: { page: HubPage; arg: string | null },requestId?:string): void {
  route = from ? { page, arg, from: from.page, fromArg: from.arg } : route.page === page ? { page, arg, from: route.from, fromArg: route.fromArg } : { page, arg, from: route.page, fromArg: route.arg };
  if(page==='task' && requestId)route={...route,requestId};
  for (const l of routeListeners) l();
  openHubScreen();
}
/** Go back to a page exactly as it was, breadcrumb included. */
export function restoreHub(to: HubRoute): void {
  route = to;
  for (const l of routeListeners) l();
  openHubScreen();
}
/** The current route, outside React (tests, command handlers). */
export function hubRoute(): HubRoute { return route; }
export function useHubRoute(): HubRoute { return useSyncExternalStore(l => { routeListeners.add(l); return () => routeListeners.delete(l); }, () => route); }

// --- workspace snapshot ------------------------------------------------------------------------------------------------
interface WorkspaceState { snapshot: WorkspaceSnapshot | null; error: string; loading: boolean }
let state: WorkspaceState = { snapshot: null, error: '', loading: false };
const listeners = new Set<() => void>();
const set = (patch: Partial<WorkspaceState>) => { state = { ...state, ...patch }; for (const l of listeners) l(); };
let snapshotReads = 0;
let viewers = 0, dirty = true, inflight: Promise<void> | null = null, timer: ReturnType<typeof setTimeout> | null = null;
const taskListeners = new Set<(ids: string[]) => void>();
const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

/** The snapshot as last read, outside React. */
export const workspaceSnapshot = (): WorkspaceSnapshot | null => state.snapshot;
export function refreshWorkspace(refresh = false): Promise<void> {
  if (inflight && !refresh) return inflight;
  dirty = false;
  if (!state.snapshot) set({ loading: true });
  // Only the newest read may land: a slower read started before an org switch must not bring the old org back.
  const mine = ++snapshotReads;
  const read: Promise<void> = invoke('paperclip.snapshot', refresh ? { refresh: true } : {})
    .then(snapshot => { if (mine === snapshotReads) set({ snapshot, error: '', loading: false }); }, cause => { if (mine === snapshotReads) set({ error: cause instanceof Error ? cause.message : String(cause), loading: false }); })
    .finally(() => { if (inflight === read) inflight = null; });
  inflight = read;
  return read;
}
function schedule(delay = 250) {
  if (!viewers || hidden()) { dirty = true; return; }
  if (timer) return;
  timer = setTimeout(() => { timer = null; void refreshWorkspace(); }, delay);
}
const LOCAL_EVENTS = new Set(['projectChanged', 'mailboxChanged', 'workChanged']);
function onEvent(event: AgentEvent) {
  if (event.type === 'projectsWorkspaceChanged') { if (event.taskIds.length) for (const l of taskListeners) l(event.taskIds); schedule(); return; }
  if (LOCAL_EVENTS.has(event.type)) { if (event.type === 'projectChanged') for (const l of taskListeners) l([event.taskId]); schedule(400); }
}
let unsubscribeEvents: (() => void) | null = null;
function onVisibility() {
  const visible = !hidden();
  void invoke('paperclip.watch', { visible: visible && viewers > 0 }).catch(() => undefined);
  if (visible && dirty && viewers) schedule(0);
}
/** Each mounted viewer (a hub page, the sidebar's Paperclip projects) keeps the snapshot live; the last one to leave stops it. */
export function useWorkspace(enabled = true): WorkspaceState {
  useEffect(() => {
    if (!enabled) return;
    viewers++;
    if (viewers === 1) { unsubscribeEvents = subscribe(onEvent); document.addEventListener('visibilitychange', onVisibility); }
    void invoke('paperclip.watch', { visible: !hidden() }).catch(() => undefined);
    if (dirty || !state.snapshot) void refreshWorkspace();
    return () => {
      viewers--;
      if (viewers === 0) {
        unsubscribeEvents?.(); unsubscribeEvents = null;
        document.removeEventListener('visibilitychange', onVisibility);
        if (timer) { clearTimeout(timer); timer = null; }
        dirty = true;
        void invoke('paperclip.watch', { visible: false }).catch(() => undefined);
      }
    };
  }, [enabled]);
  return useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l); }, () => state);
}
export function onTasksChanged(listener: (ids: string[]) => void): () => void { taskListeners.add(listener); return () => taskListeners.delete(listener); }

// --- the sidebar Inbox badge -----------------------------------------------------------------------------------------------
let badge: WorkspaceBadge | null = null;
const badgeListeners = new Set<() => void>();
let badgeTimer: ReturnType<typeof setTimeout> | null = null, badgeDirty = true, badgeSubscribed = false;
const BADGE_EVENTS = new Set(['projectsWorkspaceChanged', 'projectChanged', 'mailboxChanged', 'workChanged']);
let badgeReadAt = 0;
function loadBadge() {
  badgeDirty = false; badgeReadAt = Date.now();
  void invoke('paperclip.badge', {}).then(next => {
    if (badge && next.inbox === badge.inbox && next.liveRuns === badge.liveRuns && next.connected === badge.connected && next.mail === badge.mail) return;
    badge = next; for (const l of badgeListeners) l();
  }, () => undefined);
}
function queueBadge(delay: number) {
  if (hidden()) { badgeDirty = true; return; }
  if (badgeTimer) return;
  badgeTimer = setTimeout(() => { badgeTimer = null; loadBadge(); }, delay);
}
/** Refetched after events (coalesced over 1.5 s) and when the window is shown again. A server that sends no events is asked once a minute (badgePoll.ts), never while the window is idle. */
export function useInboxBadge(): WorkspaceBadge | null {
  useEffect(() => {
    if (badgeSubscribed) return;
    badgeSubscribed = true;
    subscribe(event => { if (BADGE_EVENTS.has(event.type)) queueBadge(1500); });
    document.addEventListener('visibilitychange', () => { if (!hidden() && badgeDirty) queueBadge(0); });
    queueBadge(2500);
    startBadgePoll({ connected: () => badge?.connected === true, lastReadAt: () => badgeReadAt, load: loadBadge, active: () => !hidden() });
  }, []);
  return useSyncExternalStore(l => { badgeListeners.add(l); return () => badgeListeners.delete(l); }, () => badge);
}

// --- Inbox dismissals (#189) ---------------------------------------------------------------------------------------------
// Read once, then kept here: Dismiss updates this map at once and saves in the background. Shared by the Inbox and the badge.
let dismissals: ReadonlyMap<string, string> = new Map();
let dismissalsLoaded = false;
const dismissalListeners = new Set<() => void>();
const setDismissals = (next: ReadonlyMap<string, string>) => { dismissals = next; for (const l of dismissalListeners) l(); };
export function useInboxDismissals(): ReadonlyMap<string, string> {
  useEffect(() => {
    if (dismissalsLoaded) return;
    dismissalsLoaded = true;
    void invoke('paperclip.inbox.dismissed', {}).then(result => {
      if (!result?.items?.length) return;
      const next = new Map(dismissals);
      for (const item of result.items) if (!next.has(item.id)) next.set(item.id, item.at);
      setDismissals(next);
    }, () => { dismissalsLoaded = false; });
  }, []);
  return useSyncExternalStore(l => { dismissalListeners.add(l); return () => dismissalListeners.delete(l); }, () => dismissals);
}
// The last few Inbox actions, so `u` can take the latest back (C3).
type InboxUndo = { kind: 'dismiss'; id: string; at: string; title: string } | { kind: 'read'; ids: string[]; count: number };
const undoStack: InboxUndo[] = [];
export function rememberInboxRead(ids: readonly string[]): void { if (ids.length) { undoStack.push({ kind: 'read', ids: [...ids], count: ids.length }); if (undoStack.length > 20) undoStack.shift(); } }
export const canUndoInbox = (): boolean => undoStack.length > 0;
/** Takes back the latest dismissal or mark-read. Returns what it did, or null when there is nothing to undo. */
export async function undoInbox(): Promise<string | null> {
  const last = undoStack.pop(); if (!last) return null;
  if (last.kind === 'dismiss') {
    const next = new Map(dismissals); next.delete(last.id); setDismissals(next);
    try { await invoke('paperclip.inbox.restore', { id: last.id }); } catch (cause) { setDismissals(new Map(dismissals).set(last.id, last.at)); throw cause; }
    return `Brought back “${last.title}”.`;
  }
  await invoke('work.inbox.unread', { items: last.ids.map(id => ({ id })) });
  return last.count === 1 ? 'Marked it unread again.' : `Marked ${last.count} items unread again.`;
}
/** Hides an Inbox item until it changes. The chat, task or mail it points at is kept. */
export function dismissInboxItem(item: { id: string; at: string; title?: string }, opts: { remember?: boolean } = {}): Promise<void> {
  if (opts.remember !== false) { undoStack.push({ kind: 'dismiss', id: item.id, at: item.at, title: item.title ?? 'the item' }); if (undoStack.length > 20) undoStack.shift(); }
  const previous = dismissals.get(item.id);
  setDismissals(new Map(dismissals).set(item.id, item.at));
  return invoke('paperclip.inbox.dismiss', { id: item.id, at: item.at }).then(() => undefined, cause => {
    if (dismissals.get(item.id) === item.at) { const next = new Map(dismissals); if (previous === undefined) next.delete(item.id); else next.set(item.id, previous); setDismissals(next); }
    throw cause;
  });
}

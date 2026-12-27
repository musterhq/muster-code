/**
 * Muster Server web UI: the first-run checklist's state. What counts as done is read from the server (people, invites, workers,
 * projects, tickets, the Inbox); the only things kept in this browser are which pages the person has opened, whether they
 * skipped the guide, and which kind of person they were when it first ran. Inert in the desktop app.
 */
import {useEffect, useMemo, useState, useSyncExternalStore} from 'react';
import {isWebHost, serverBridge} from './webHost';
import {useRoleView} from './serverRole';
import {useWorkspace} from './hubStore';
import {useStoreSelector} from './useStore';
import {useNoProvider} from './components/SetupGuide';
import {welcomeProgress, welcomeRole, welcomeSteps, type WelcomeFacts, type WelcomeRole, type WelcomeSeen, type WelcomeStep} from './welcomeSteps';

interface Saved { dismissed: boolean; seen: WelcomeSeen[]; role: WelcomeRole | null }
const EMPTY: Saved = {dismissed: false, seen: [], role: null};
const KEY = (userId: string) => `muster.welcome.v1.${userId}`;

let current: {userId: string; saved: Saved} | null = null;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

function userId(): string | null { return serverBridge()?.info().user?.id ?? null; }
function read(id: string): Saved {
  try {
    const raw = window.localStorage.getItem(KEY(id));
    if (!raw) return {...EMPTY};
    const parsed = JSON.parse(raw) as Partial<Saved>;
    return {dismissed: parsed.dismissed === true, seen: Array.isArray(parsed.seen) ? parsed.seen.filter((s): s is WelcomeSeen => s === 'project' || s === 'inbox' || s === 'ticket') : [], role: typeof parsed.role === 'string' ? parsed.role as WelcomeRole : null};
  } catch { return {...EMPTY}; }
}
function now(): Saved | null {
  const id = userId();
  if (!id) return null;
  if (current?.userId !== id) current = {userId: id, saved: read(id)};
  return current.saved;
}
function write(patch: Partial<Saved>): void {
  const id = userId();
  if (!id || !isWebHost()) return;
  const next: Saved = {...(now() ?? EMPTY), ...patch};
  current = {userId: id, saved: next};
  try { window.localStorage.setItem(KEY(id), JSON.stringify(next)); } catch { /* private mode: the guide still works for this tab */ }
  emit();
}

/** The person opened one of the places the guide asks about. */
export function markSeen(kind: WelcomeSeen): void {
  if (!isWebHost()) return;
  const saved = now();
  if (!saved || saved.seen.includes(kind)) return;
  write({seen: [...saved.seen, kind]});
}
export function skipWelcome(): void { write({dismissed: true}); }
/** Help › Welcome guide: shows the checklist again with what is already done ticked. */
export function replayWelcome(): void { write({dismissed: false}); }
/** For tests. */
export function resetWelcome(): void { current = null; emit(); }

interface ServerFacts { projects: number; owned: number; teammates: number; invites: number; workers: number | null }
const NONE: ServerFacts = {projects: 0, owned: 0, teammates: 0, invites: 0, workers: null};

async function readServerFacts(): Promise<ServerFacts> {
  const bridge = serverBridge();
  if (!bridge) return NONE;
  await bridge.ready;
  const me = bridge.info().user;
  const admin = me?.role === 'owner' || me?.role === 'admin';
  const ask = async <T,>(command: string): Promise<T | null> => { try { return await bridge.invoke<T>(command); } catch { return null; } };
  const [mine, users, invites, workers] = await Promise.all([
    ask<Array<{id: string; role: string; members?: Array<{userId: string}>}>>('server.projects.mine'),
    admin ? ask<Array<{id: string}>>('server.users.list') : Promise.resolve(null),
    ask<Array<{status: string}>>('server.invites.list'),
    admin ? ask<Array<unknown>>('server.workers.list') : Promise.resolve(null),
  ]);
  const projects = Array.isArray(mine) ? mine : [];
  const others = new Set<string>();
  for (const p of projects) for (const m of p.members ?? []) if (m.userId !== me?.id) others.add(m.userId);
  return {
    projects: projects.length,
    owned: admin ? 0 : projects.filter(p => p.role === 'owner').length,
    teammates: admin && Array.isArray(users) ? Math.max(0, users.length - 1) : others.size,
    invites: Array.isArray(invites) ? invites.filter(i => i.status === 'pending' || i.status === 'used').length : 0,
    workers: Array.isArray(workers) ? workers.length : null,
  };
}

/** True when the person skipped the guide (so nothing needs to be held open for it while the server answers). */
export function useWelcomeSkipped(): boolean {
  return useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l); }, () => now()?.dismissed === true);
}

export interface WelcomeModel {
  /** False in the desktop app, before the server has answered, and after the person skipped (until Help brings it back). */
  visible: boolean;
  role: WelcomeRole;
  steps: WelcomeStep[];
  progress: ReturnType<typeof welcomeProgress>;
  /** A ticket worth opening from "open a ticket", if there is one. */
  ticketId: string | null;
  projectId: string | null;
}

/** The checklist for the person on this page, or null while the server has not answered. Re-reads on focus. */
export function useWelcome(): WelcomeModel | null {
  const web = isWebHost();
  const saved = useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l); }, now);
  const role = useRoleView();
  const ws = useWorkspace(web);
  const chats = useStoreSelector(state => state.snapshot?.chats.length ?? 0);
  const noProvider = useNoProvider();
  const screen = useStoreSelector(state => state.screen);
  const server = useServerFacts(web, screen);
  return useMemo(() => {
    // Wait for the workspace read too (or its failure): the reviewer list comes from it, and a card that re-sorts itself after it appears is worse than a short wait.
    if (!web || !saved || !role?.orgRole || !server || (!ws.snapshot && !ws.error)) return null;
    const snapshot = ws.snapshot;
    const hosted = (snapshot?.tasks ?? []).filter(t => t.source === 'paperclip' || t.hosted);
    const reviewTask = (snapshot?.inbox ?? []).find(i => i.kind === 'review' && i.taskId);
    const facts: WelcomeFacts = {
      orgRole: role.orgRole, projects: server.projects, owned: server.owned, teammates: server.teammates, invites: server.invites, workers: server.workers,
      modelConnected: role.orgRole === 'owner' || role.orgRole === 'admin' ? !noProvider : null,
      tickets: hosted.length, reviewing: (snapshot?.inbox ?? []).filter(i => i.kind === 'review').length, chats,
    };
    const kind = welcomeRole(facts, saved.role);
    if (saved.role !== kind) queueMicrotask(() => write({role: kind}));
    const steps = welcomeSteps(kind, facts, new Set(saved.seen));
    return {visible: !saved.dismissed, role: kind, steps, progress: welcomeProgress(steps), ticketId: reviewTask?.taskId ?? hosted[0]?.id ?? null, projectId: hosted[0]?.projectId ?? null};
  }, [web, saved, role, ws.snapshot, chats, noProvider, server]);
}

/** The server's side of the checklist; read again when the person returns to the tab or moves to another screen (an invite made in Settings shows on coming back). */
function useServerFacts(web: boolean, where: string): ServerFacts | null {
  const [facts, setFacts] = useState<ServerFacts | null>(null);
  useEffect(() => {
    if (!web) return;
    let alive = true;
    const load = () => { void readServerFacts().then(next => { if (alive) setFacts(next); }, () => { if (alive) setFacts(prev => prev ?? NONE); }); };
    load();
    window.addEventListener('focus', load);
    return () => { alive = false; window.removeEventListener('focus', load); };
  }, [web, where]);
  return facts;
}

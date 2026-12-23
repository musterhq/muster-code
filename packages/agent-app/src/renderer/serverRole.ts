/**
 * Muster Server web UI: who the signed-in person is here (organisation role, role on each project), read from the server's own
 * answers (`server.me` through the bridge, `server.projects.mine`). Inert in the desktop app, where nobody is restricted.
 * Read-only: the server decides what a role may do (roleReasons.ts only explains it).
 */
import {useEffect, useSyncExternalStore} from 'react';
import {isWebHost, serverBridge} from './webHost';
import {roleGate, type Gate, type GuardedAction, type OrgRole, type ProjectRole, type RoleView} from './roleReasons';

interface Loaded { orgRole: OrgRole | null; projects: Map<string, ProjectRole> }
let loaded: Loaded | null = null;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

export function refreshServerRole(): Promise<void> {
  const bridge = serverBridge();
  if (!bridge) return Promise.resolve();
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      await bridge.ready;
      const orgRole = bridge.info().user?.role ?? null;
      const mine = await bridge.invoke<Array<{id: string; role: ProjectRole}>>('server.projects.mine');
      loaded = {orgRole, projects: new Map((Array.isArray(mine) ? mine : []).map(p => [p.id, p.role]))};
    } catch {
      // Unknown: keep what we had. A control that stays on is still refused by the server in words (refusalText).
      loaded = loaded ?? {orgRole: bridge.info().user?.role ?? null, projects: new Map()};
    } finally { inflight = null; emit(); }
  })();
  return inflight;
}

/** Forget what was read (after a sign-out, a role change, a new grant). */
export function resetServerRole(): void { loaded = null; inflight = null; emit(); }

/** The person's role, optionally on one project; null on the desktop app and until the first read lands. */
export function useRoleView(projectId?: string | null): RoleView | null {
  const state = useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l); }, () => loaded);
  useEffect(() => {
    if (!isWebHost()) return;
    if (!loaded) void refreshServerRole();
    const onFocus = () => void refreshServerRole();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);
  if (!isWebHost() || !state) return null;
  return {orgRole: state.orgRole, projectRole: projectId ? state.projects.get(projectId) ?? null : null};
}

const ON: Gate = {allowed: true, reason: null};
/** The gate for one control: always on in the desktop app and until the role is known, so a slow read never locks anyone out. */
export function useGate(action: GuardedAction, projectId?: string | null): Gate {
  const view = useRoleView(projectId);
  if (!view || !view.orgRole) return ON;
  return roleGate(action, view);
}

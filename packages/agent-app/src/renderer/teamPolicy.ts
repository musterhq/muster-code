import {useEffect, useSyncExternalStore} from 'react';
import {isServerAdmin, isWebHost, serverBridge} from './webHost.ts';

/** server.teamPolicy.get / set (#1077). Only a hosted team has one; standalone and desktop never read it. */
export interface TeamPolicy { personalAgents: boolean; showModelControls: boolean; canManage: boolean }
type Snapshot = { policy: TeamPolicy | null; loaded: boolean };

const empty: Snapshot = { policy: null, loaded: false };
let snapshot = empty;
let bridge: ReturnType<typeof serverBridge> = null;
let principal = '';
let sequence = 0;      // the newest request wins; an older answer is dropped
let running = false;   // one read in flight at a time
let again = false;     // something asked for a refresh while one was running
const listeners = new Set<() => void>();
const publish = (next: Snapshot) => { snapshot = next; listeners.forEach(listener => listener()); };

/** Anything other than the exact contract counts as "no policy", so a missing, denied or older server fails closed. */
export function parseTeamPolicy(value: unknown): TeamPolicy | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.personalAgents !== 'boolean' || typeof v.showModelControls !== 'boolean' || typeof v.canManage !== 'boolean') return null;
  return { personalAgents: v.personalAgents, showModelControls: v.showModelControls, canManage: v.canManage };
}

function identity() {
  const user = serverBridge()?.info()?.user;
  return user ? `${user.id}:${user.role}` : '';
}
const sameActor = (server: unknown) => server === serverBridge() && principal === identity();

/** Read the policy again. Calls made while a read is running collapse into one follow-up read. A different server or
 *  person starts from nothing, so a previous person's policy is never shown. */
export function refreshTeamPolicy(): void {
  const server = serverBridge();
  if (!server) return;
  if (!sameActor(bridge)) { bridge = server; principal = identity(); sequence++; again = false; publish(empty); }
  if (running) { again = true; return; }
  running = true;
  const request = ++sequence;
  void server.ready.then(() => server.invoke('server.teamPolicy.get', {}))
    .then(parseTeamPolicy, () => null)
    .then(policy => { if (request === sequence && sameActor(server)) publish({ policy, loaded: true }); })
    .finally(() => { running = false; if (again) { again = false; refreshTeamPolicy(); } });
}

export async function saveTeamPolicy(input: { personalAgents: boolean; showModelControls: boolean }): Promise<TeamPolicy> {
  const server = serverBridge();
  if (!server || !isServerAdmin() || !read().policy?.canManage) throw new Error('Team settings are unavailable.');
  const actor = principal;
  const request = ++sequence;
  const policy = parseTeamPolicy(await server.invoke('server.teamPolicy.set', input));
  if (!policy || !sameActor(server) || actor !== principal) throw new Error('The server did not confirm the change.');
  if (request === sequence) publish({ policy, loaded: true }); else refreshTeamPolicy();
  return policy;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); if (!listeners.size) { sequence++; bridge = null; principal = ''; snapshot = empty; } };
};
const read = () => sameActor(bridge) ? snapshot : empty;

/** The policy for the signed-in person. Refreshes on the first use, when the live stream reconnects (the server then
 *  sends a snapshot), and when the window regains focus: no timers. */
export function useTeamPolicy(): Snapshot {
  const value = useSyncExternalStore(subscribe, read, read);
  const server = serverBridge(), key = identity();
  useEffect(() => { if (server && !sameActor(bridge)) refreshTeamPolicy(); }, [server, key]);
  useEffect(() => {
    if (!isWebHost()) return;
    const stop = window.muster?.subscribe?.(event => { if ((event as {type?: string}).type === 'snapshot') refreshTeamPolicy(); });
    const onFocus = () => refreshTeamPolicy();
    const onVisible = () => { if (document.visibilityState === 'visible') refreshTeamPolicy(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);
    return () => { stop?.(); window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onVisible); };
  }, []);
  return value;
}

/** Employees on a hosted team do not configure models: the existing default sends. Admins, and everyone once an admin
 *  turns controls on, keep the picker. Standalone and desktop are untouched. */
export function useModelControlsVisible(): boolean {
  const { policy } = useTeamPolicy();
  if (!isWebHost()) return true;
  return isServerAdmin() || policy?.showModelControls === true;
}

/** Personal agents are opt-in on a hosted team. */
export function usePersonalAgentsVisible(): boolean {
  const { policy } = useTeamPolicy();
  if (!isWebHost()) return true;
  return policy?.personalAgents === true;
}

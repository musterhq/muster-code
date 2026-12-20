import {useEffect, useSyncExternalStore} from 'react';
import {isServerAdmin, isWebHost, serverBridge} from './webHost.ts';

/** server.teamPolicy.get / set (#1077). Only a hosted team has one; standalone and desktop never read it. */
export interface TeamPolicy { personalAgents: boolean; showModelControls: boolean; canManage: boolean }
type Snapshot = { policy: TeamPolicy | null; loaded: boolean };

const empty: Snapshot = { policy: null, loaded: false };
let snapshot = empty;
let bridge: ReturnType<typeof serverBridge> = null;
let principal = '';
let generation = 0;
const listeners = new Set<() => void>();
const publish = (next: Snapshot) => { snapshot = next; listeners.forEach(listener => listener()); };

/** Anything other than the exact contract counts as "no policy", so a missing or older server fails closed. */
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

export function loadTeamPolicy(): void {
  const server = serverBridge();
  if (!server) return;
  bridge = server;
  principal = identity();
  const request = ++generation;
  publish(empty);
  void server.ready.then(() => server.invoke('server.teamPolicy.get', {}))
    .then(parseTeamPolicy, () => null)
    .then(policy => {
      if (generation === request && server === serverBridge() && principal === identity()) publish({ policy, loaded: true });
    });
}

export async function saveTeamPolicy(input: { personalAgents: boolean; showModelControls: boolean }): Promise<TeamPolicy> {
  const server = serverBridge();
  if (!server || !isServerAdmin() || !read().policy?.canManage) throw new Error('Team settings are unavailable.');
  const request = ++generation;
  const policy = parseTeamPolicy(await server.invoke('server.teamPolicy.set', input));
  if (!policy || request !== generation || bridge !== serverBridge() || principal !== identity()) throw new Error('The server did not confirm the change.');
  publish({ policy, loaded: true });
  return policy;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) { generation++; bridge = null; snapshot = empty; }
  };
};
const read = () => bridge === serverBridge() && principal === identity() ? snapshot : empty;

export function useTeamPolicy(): Snapshot {
  const value = useSyncExternalStore(subscribe, read, read);
  const server = serverBridge(), key = identity();
  useEffect(() => {
    if (server && (server !== bridge || key !== principal)) loadTeamPolicy();
  }, [server, key]);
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

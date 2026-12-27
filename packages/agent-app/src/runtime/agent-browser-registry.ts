/**
 * A named agent's browser profile lives in the desktop main process (an Electron session partition), not in the runtime bundle.
 * Main hands the runtime this narrow handle through a process-global slot, like the sandbox host, so that deleting an agent can remove its sign-ins.
 */
export interface AgentBrowserHost {
  /** Closes every tab of the profile and erases its cookies, storage, cache and saved sessions. */
  clearProfile(profileId: string): Promise<void>;
}
const SLOT = Symbol.for('muster.agentBrowserHost');
export function registerAgentBrowserHost(host: AgentBrowserHost | undefined): void { (globalThis as Record<symbol, unknown>)[SLOT] = host; }
export function currentAgentBrowserHost(): AgentBrowserHost | undefined { return (globalThis as Record<symbol, unknown>)[SLOT] as AgentBrowserHost | undefined; }

import type { AuditLog } from './audit.ts';
import type { ConnectorRegistry } from './connectors/registry.ts';
import type { RuntimeHost } from './runtime-host.ts';
import type { ServerStore } from './store/types.ts';

/**
 * What else stops when a person is removed from the server, or from one project, beyond the sessions, tokens and sockets that
 * `Accounts` and the server already close. Each part is independent and best effort: a failure in one is reported in the audit detail
 * and never leaves the person able to sign in (their account is already revoked before this runs).
 *
 *  - connectors they set up are suspended, not deleted, and say who owned them (ConnectorRegistry.suspendOwnedBy);
 *  - hosted workers they registered are revoked and every lease held for them ends at once (HostedWorkers.afterRemoval);
 *  - automations they created are paused, not deleted: an automation keeps acting as the person who made it, so it must not outlive them
 *    (their owner stays on record, and an administrator resumes or deletes each one); if the runtime is down the removal stays pending and is retried;
 *  - tickets still assigned to them are listed so an administrator can reassign them: a ticket owner has to be a user who can act,
 *    so the server never reassigns work silently.
 */
export type RemovalDetail = { connectorsSuspended?: string[]; automationsSuspended?: string[]; workersRevoked?: string[]; leasesReleased?: number; ticketsStillAssigned?: Array<{ projectId: string; taskId: string }>; cascadeErrors?: string[] };

export class RemovalCascade {
  constructor(private readonly deps: { store: ServerStore; registry: () => ConnectorRegistry | null; runtime?: () => Pick<RuntimeHost, 'running' | 'invoke'> | null; audit: AuditLog; log?: (line: string) => void }) {}

  /** The person was removed from the server. The returned detail is merged into the single audit entry for the removal. */
  async removed(userId: string): Promise<RemovalDetail> {
    const detail: RemovalDetail = {};
    const errors: string[] = [];
    try {
      const names = await this.deps.registry()?.suspendOwnedBy(userId);
      if (names?.length) detail.connectorsSuspended = names;
    } catch (error) { errors.push(`connectors: ${(error as Error).message}`); }
    try {
      const paused = await this.pauseAutomations(userId);
      if (paused.length) detail.automationsSuspended = paused;
    } catch (error) { errors.push(`automations: ${(error as Error).message}`); }
    try {
      const out = await this.deps.store.hostedWorkers?.afterRemoval(userId);
      if (out) {
        if (out.workersRevoked.length) detail.workersRevoked = out.workersRevoked;
        if (out.leasesReleased) detail.leasesReleased = out.leasesReleased;
        if (out.ticketsStillAssigned.length) detail.ticketsStillAssigned = out.ticketsStillAssigned;
      }
    } catch (error) { errors.push(`hosted work: ${(error as Error).message}`); }
    if (errors.length) { detail.cascadeErrors = errors; this.deps.log?.(`removal of ${userId}: ${errors.join('; ')}`); }
    return detail;
  }

  /** Pauses every automation the person created. Pausing is idempotent, so a retry after a partial failure is safe; one that no longer exists is skipped. */
  private async pauseAutomations(userId: string): Promise<string[]> {
    const ids = await this.deps.store.automationsOwnedBy(userId);
    if (!ids.length) return [];
    const runtime = this.deps.runtime?.();
    if (!runtime?.running) throw new Error('the agent runtime is not running, so their automations are not paused yet');
    const list = await runtime.invoke('automations.list', undefined) as Array<{ id: string; paused: boolean }>;
    const live = new Map(list.map(a => [a.id, a.paused]));
    const paused: string[] = [], failed: string[] = [];
    for (const id of ids) {
      if (!live.has(id) || live.get(id) === true) continue;
      try { await runtime.invoke('automations.pause', { id }); paused.push(id); } catch { failed.push(id); }
    }
    if (failed.length) throw new Error(`${failed.length} automation(s) could not be paused`);
    return paused;
  }

  /** The person was removed from one project: leases they hold there end now. Returns what to add to that audit entry. */
  async removedFromProject(userId: string, projectId: string): Promise<RemovalDetail> {
    try {
      const out = await this.deps.store.hostedWorkers?.afterRemoval(userId, projectId);
      if (!out) return {};
      return { ...(out.leasesReleased ? { leasesReleased: out.leasesReleased } : {}), ...(out.ticketsStillAssigned.length ? { ticketsStillAssigned: out.ticketsStillAssigned } : {}) };
    } catch (error) { this.deps.log?.(`removal of ${userId} from ${projectId}: ${(error as Error).message}`); return { cascadeErrors: [`hosted work: ${(error as Error).message}`] }; }
  }
}

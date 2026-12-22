import type { AuditLog } from './audit.ts';
import type { ConnectorRegistry } from './connectors/registry.ts';
import type { ServerStore } from './store/types.ts';

/**
 * What else stops when a person is removed from the server, or from one project, beyond the sessions, tokens and sockets that
 * `Accounts` and the server already close. Each part is independent and best effort: a failure in one is reported in the audit detail
 * and never leaves the person able to sign in (their account is already revoked before this runs).
 *
 *  - connectors they set up are suspended, not deleted, and say who owned them (ConnectorRegistry.suspendOwnedBy);
 *  - hosted workers they registered are revoked and every lease held for them ends at once (HostedWorkers.afterRemoval);
 *  - tickets still assigned to them are listed so an administrator can reassign them: a ticket owner has to be a user who can act,
 *    so the server never reassigns work silently.
 */
export type RemovalDetail = { connectorsSuspended?: string[]; workersRevoked?: string[]; leasesReleased?: number; ticketsStillAssigned?: Array<{ projectId: string; taskId: string }>; cascadeErrors?: string[] };

export class RemovalCascade {
  constructor(private readonly deps: { store: ServerStore; registry: () => ConnectorRegistry | null; audit: AuditLog; log?: (line: string) => void }) {}

  /** The person was removed from the server. The returned detail is merged into the single audit entry for the removal. */
  async removed(userId: string): Promise<RemovalDetail> {
    const detail: RemovalDetail = {};
    const errors: string[] = [];
    try {
      const names = await this.deps.registry()?.suspendOwnedBy(userId);
      if (names?.length) detail.connectorsSuspended = names;
    } catch (error) { errors.push(`connectors: ${(error as Error).message}`); }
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

  /** The person was removed from one project: leases they hold there end now. Returns what to add to that audit entry. */
  async removedFromProject(userId: string, projectId: string): Promise<RemovalDetail> {
    try {
      const out = await this.deps.store.hostedWorkers?.afterRemoval(userId, projectId);
      if (!out) return {};
      return { ...(out.leasesReleased ? { leasesReleased: out.leasesReleased } : {}), ...(out.ticketsStillAssigned.length ? { ticketsStillAssigned: out.ticketsStillAssigned } : {}) };
    } catch (error) { this.deps.log?.(`removal of ${userId} from ${projectId}: ${(error as Error).message}`); return { cascadeErrors: [`hosted work: ${(error as Error).message}`] }; }
  }
}

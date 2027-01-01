import type { DomainName } from '../../shared/domains/index.ts';
import type { DomainContext, DomainFactory, DomainHandler, DomainModule, DomainPowerEvent } from './types.ts';
import { createModelsDomain } from './models.ts';
import { createMemoryDomain } from './memory.ts';
import { createSettingsDomain } from './settings.ts';
import { createProjectsDomain } from './projects.ts';
import { createGitDomain } from './git.ts';
import { createSubagentsDomain } from './subagents.ts';
import { createReviewDomain } from './review.ts';
import { createAutomationsDomain } from './automations.ts';
import { createComputerDomain } from './computer.ts';
import { createProvidersDomain } from './providers.ts';
import { createExtensionsDomain } from './extensions.ts';
import { createFilesDomain } from './files.ts';
import { createSearchDomain } from './search.ts';
import { createMcpDomain } from './mcp.ts';
import { createArtifactsDomain } from './artifacts.ts';
import { createGoalsDomain } from './goals.ts';
import { createMailboxDomain } from './mailbox.ts';
import { createDelegationDomain } from './delegation.ts';
import { createSandboxDomain } from './sandbox.ts';
import { createImportDomain } from './import.ts';
import { createGitHubDomain } from './github.ts';
import { createStashesDomain } from './stashes.ts';
import { createCiDomain } from './ci.ts';
import { createTerminalDomain } from './terminal.ts';
import { createSetupDomain } from './setup.ts';
import { createPaperclipDomain } from './paperclip.ts';
import { createMusterServerDomain } from './muster-server.ts';
import { createWorkDomain } from './work.ts';
import { createInsightDomain } from './insight.ts';
import { createBackupsDomain } from './backups.ts';
import { createOfficeDomain } from './office.ts';
import { createOrgDomain } from './org.ts';
import { createEnvsDomain } from './envs.ts';
import { createCheckoutDomain } from './checkout.ts';
import { createDictationDomain } from './dictation.ts';
import { createCompareDomain } from './compare.ts';
import { createMobileDomain } from './mobile.ts';
import { createRemoteDomain } from './remote.ts';
import { createForgeDomain } from './forge.ts';
import { createWaitsDomain } from './waits.ts';

export const DOMAIN_FACTORIES: Record<DomainName, DomainFactory> = {models: createModelsDomain, memory: createMemoryDomain, settings: createSettingsDomain, projects: createProjectsDomain, git: createGitDomain, subagents: createSubagentsDomain, review: createReviewDomain, automations: createAutomationsDomain, computer: createComputerDomain, providers: createProvidersDomain, extensions: createExtensionsDomain, files: createFilesDomain, search: createSearchDomain, mcp: createMcpDomain, artifacts: createArtifactsDomain, goals: createGoalsDomain, mailbox: createMailboxDomain, sandbox: createSandboxDomain, 'import': createImportDomain, stashes: createStashesDomain, github: createGitHubDomain, ci: createCiDomain, terminal: createTerminalDomain, setup: createSetupDomain, paperclip: createPaperclipDomain, musterServer: createMusterServerDomain, work: createWorkDomain, insight: createInsightDomain, backups: createBackupsDomain, org: createOrgDomain, envs: createEnvsDomain, checkout: createCheckoutDomain, office: createOfficeDomain, dictation: createDictationDomain, compare: createCompareDomain, mobile: createMobileDomain, delegation: createDelegationDomain, remote: createRemoteDomain, forge: createForgeDomain, waits: createWaitsDomain};

/** Builds every domain (plus `extra`, used by tests) and merges their handlers. A duplicate command name is a startup error. */
export function createDomains(context: DomainContext, extra: readonly DomainFactory[] = []) {
  const modules: DomainModule[] = [];
  const handlers = new Map<string, DomainHandler>();
  const internal = new Map<string, DomainHandler>();
  try {
    for (const factory of [...Object.values(DOMAIN_FACTORIES), ...extra]) {
      const module = factory(context);
      modules.push(module);
      for (const [command, handler] of Object.entries(module.handlers)) {
        if (handlers.has(command)) throw new Error(`Domain command ${command} is registered twice.`);
        handlers.set(command, handler);
      }
      for (const [name, handler] of Object.entries(module.internal ?? {})) {
        if (internal.has(name) || handlers.has(name)) throw new Error(`Domain command ${name} is registered twice.`);
        internal.set(name, handler);
      }
    }
  } catch (error) {
    // #290: a start-up that fails part-way disposes the domains it already built, so none keeps a timer (the
    // automations scheduler) running against a database the caller is about to close.
    for (const module of modules) { try { void Promise.resolve(module.dispose?.()).catch(() => undefined); } catch { /* best effort */ } }
    throw error;
  }
  let disposed = false;
  return {
    handlers,
    internal,
    async dispose(): Promise<void> { disposed = true; await Promise.allSettled(modules.map(module => module.dispose?.())); },
    /** SBX-13: one domain failing its sleep/wake hook never blocks the others. A wake after dispose (#290) does nothing:
     *  the domains' databases may already be closed. */
    async power(event: DomainPowerEvent): Promise<void> {
      if (disposed) return;
      const results = await Promise.allSettled(modules.map(async module => module.power?.(event)));
      const failed = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
      if (failed) throw failed.reason;
    },
  };
}

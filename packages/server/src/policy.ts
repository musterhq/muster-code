/**
 * Which runtime commands the server accepts over POST /rpc, and who may call them.
 *
 * - The allowlist is the app's own command map (`isCommandName` from the desktop main process); anything else is refused.
 * - `desktop`: needs the Electron main process (native menus, dialogs, embedded browser, screen capture, Quick Look, updater,
 *   host terminals). Refused with a clear "desktop only" error; the web shim handles the ones it can in the browser.
 * - `host`: changes server-wide configuration or the server host itself (providers and keys, extensions, MCP servers,
 *   registered folders, global settings). Admins and owners only.
 * - `read`: no side effects beyond reading. Viewers and up.
 * - `write`: everything else. Members and up, subject to per-project access.
 */
import { isCommandName } from '../../agent-app/src/main/commands.ts';
import type { OrgRole, ServerStore } from './store/types.ts';

export type CommandClass = 'read' | 'write' | 'host' | 'desktop';
export const ROLE_RANK: Record<OrgRole, number> = { owner: 4, admin: 3, member: 2, viewer: 1 };

const DESKTOP_EXACT = new Set([
  // #1280: main reports its own agent commands' start and exit; a remote client must never register or settle them.
  'waits.register', 'waits.settle',
  'updates.status', 'updates.check', 'updates.setAutoCheck', 'updates.install',
  'chat.contextMenu', 'folder.contextMenu', 'project.contextMenu',
  'folder.pick', 'git.clone.pickDestination', 'import.pickExport',
  'files.saveCopy', 'chat.export.file', 'project.export.file', 'files.trash', 'files.reveal',
  'files.openWith', 'files.openWith.apps', 'files.openFolderWith', 'files.openFolderWith.apps', 'files.external.reveal', 'files.external.openWith',
  'files.nativeAvailable', 'files.nativeShow', 'files.nativePosition', 'files.nativeHide',
  // A desktop's own sign-in to a connected Muster Server downloads, saves or removes a hosted worker file. This server's browsers never send these: the web shim
  // answers them from `/api/outputs/:id` and `server.output.remove` with the person's own session.
  'paperclip.file.fetch', 'paperclip.file.remove', 'paperclip.file.save',
  'clipboard.write', 'link.open', 'settings.reveal', 'providers.reveal', 'setup.openTerminal', 'setup.openSystemSettings',
  'plugins.ui.open', 'computer.permissions', 'computer.openPermissionSettings', 'computer.captureSources', 'computer.captureSource',
  'computer.accessibilityText', 'computer.image', 'computer.control', 'computer.lease', 'computer.park', 'computer.focusApp', 'providers.captureStatus',
]);
/** Whole families that run on the desktop host: embedded browser, PTY terminals and host processes, Docker scoped computers.
 *  `mobile.` (#326): phone pairing gives a phone the whole runtime, bypassing per-person project access, so it is desktop
 *  only until the server pairs phones per person (docs/mobile/DESIGN.md, phase 3). */
const DESKTOP_PREFIX = ['mcp.', 'plugins.', 'extensions.', 'browser.', 'terminal.', 'processes.', 'computer.', 'musterServer.', 'mobile.'];

/** Families that connect this server to other machines, forges or organisations, or hold the credentials for them. A member never reaches these. */
const HOST_PREFIX = ['remote.', 'forge.', 'checkout.', 'orgs.',
  // The simulators, emulators and phones attached to the server's own machine: booting, installing an app or a helper on them, or watching their screens.
  'devices.'];

const HOST_EXACT = new Set([
  // Server-wide tools, dictation and model limits, plus Paperclip inbox state shared by everyone, and an existence probe of any path on the host's disk.
  'office.runtime.download', 'office.runtime.remove', 'office.libraries.remove', 'dictation.config.set', 'models.policy.setContextWindow', 'files.external.inspect',
  'paperclip.inbox.dismiss', 'paperclip.inbox.restore', 'paperclip.import.restore',
  // The connected Paperclip server's outputs and attachments are fetched with the server's own sign-in and cached for the whole connection, with no
  // project recorded beside them, so a member cannot be limited to their own: administrators only (fail closed; 13-1232C).
  'paperclip.output.fetch', 'paperclip.output.preview', 'paperclip.attachment.image',
  // Wave 4: the server's agent API acts as one remote agent through these; people never call them.
  'project.remote.tasks', 'project.remote.task', 'project.remote.comment', 'project.remote.state', 'project.remote.doc',
  // Wave 4: SSH hosts and dev-server commands run on the server's own machine, so they are for owners and admins.
  'ssh.hosts.list', 'ssh.hosts.save', 'ssh.hosts.remove', 'ssh.hostkey.scan', 'ssh.hostkey.trust', 'ssh.test', 'ssh.chat.set', 'services.save', 'services.remove', 'services.start', 'services.stop',
  'org.export.write', 'backups.settings.set', 'backups.run', 'backups.restore', 'backups.restore.cancel', 'backups.remove',
  'settings.set', 'settings.reset', 'settings.import', 'settings.storage.cleanup', 'settings.folderModel.set',
  'providers.save', 'providers.remove', 'providers.check', 'providers.cancelCheck', 'providers.acp.save', 'providers.acp.check', 'providers.secret.set', 'providers.secret.clear',
  'providers.cli.update', 'providers.cli.rollback', 'providers.cli.cancel', 'providers.cli.check', 'providers.accounts.add', 'providers.accounts.remove',
  'extensions.sources.add', 'extensions.sources.sync', 'extensions.sources.remove', 'extensions.install', 'extensions.update', 'extensions.rollback',
  'extensions.uninstall', 'extensions.enablement.set', 'extensions.skills.save', 'extensions.skills.restore', 'skills.create',
  'memory.config.set', 'memory.config.test', 'memory.models.save', 'memory.models.delete', 'memory.models.clear', 'memory.models.refresh',
  'memory.bank.delete', 'memory.import.apply', 'memory.scope.set',
  'folder.add', 'folder.remove', 'folder.rename', 'folder.relink', 'folder.move', 'folder.reorder',
  'git.clone.start', 'git.clone.cancel', 'paperclip.config.set', 'paperclip.signin.start', 'paperclip.signin.cancel', 'paperclip.signin.signout', 'paperclip.session.set', 'paperclip.session.clear', 'paperclip.disconnect', 'paperclip.import', 'paperclip.ledger.backfill', 'import.run',
  'terminalAccess.set', 'setup.saveProgress', 'setup.refresh', 'models.policy.setHidden', 'models.policy.setPricing', 'models.policy.reset',
  'files.runActions.set', 'studio.skill.inputs.save', 'studio.skill.inputs.remove', 'automations.gate.decide', 'automations.webhook.rotate', 'automations.settings.set', 'work.inbox.read', 'work.inbox.unread', 'work.inbox.snooze', 'work.inbox.decideBy', 'work.inbox.recommend', 'paperclip.test', 'paperclip.pauseAll', 'paperclip.resumeAll', 'paperclip.agent.pause', 'paperclip.agent.resume', 'paperclip.approval.decide', 'sandbox.syncFromHost', 'sandbox.applyToHost', 'sandbox.browserPlacement.set',
]);

/** Final segments of commands that only read. */
const READ_TAIL = new Set([
  'snapshot', 'list', 'get', 'status', 'timeline', 'search', 'read', 'readFull', 'preview', 'info', 'inspect', 'browse', 'stats', 'diff', 'changes',
  'log', 'blame', 'branches', 'events', 'catalog', 'inventory', 'installed', 'transcript', 'capabilities', 'usage', 'identity', 'query', 'latest',
  'runs', 'versions', 'version', 'asset', 'document', 'workbook', 'quickOpen', 'searchContent', 'conflicts', 'conflictFile', 'compare', 'refDiff',
  'commitDetail', 'headMessage', 'marks', 'baselines', 'fileDiff', 'checks', 'files', 'threads', 'conversation', 'repo', 'summary', 'tools', 'logs',
  'observations', 'jobs', 'archives', 'engine', 'offers', 'defaults', 'diagnostics', 'storage', 'badge', 'ledger', 'dashboard', 'sources', 'contextTelemetry',
  'export', 'worktree.list', 'defaultDestination', 'terminalShells', 'select', 'watch', 'pullRequests', 'compareUrl', 'diagnose', 'editOptions', 'editRestorePreview',
  'recall', 'plan', 'dismissed', 'checkLog', 'directives', 'detect', 'archives', 'deletes', 'authorize',
]);
const READ_EXACT = new Set(['org.imports.pending', 'services.previews', 'search.workspace', 'insight.costs', 'insight.profile', 'insight.reflect.inbox', 'studio.skill.fromTask', 'studio.skill.templates', 'work.overlay', 'work.project.meta', 'work.outputs.state', 'work.summaries.revision', 'work.inbox.state', 'automations.templates', 'project.gov.state', 'project.gov.task', 'project.gov.summary', 'project.budget.check', 'project.agent.gov.get', 'project.secrets.list', 'project.secrets.audit', 'app.snapshot', 'chat.timeline', 'chat.timelineDigest', 'chat.timelineItem', 'chat.timelineRevision', 'chat.timelineSince', 'workspace.watch', 'git.status', 'git.changes', 'memory.list', 'memory.search', 'memory.inspect',
  'hindsight.status', 'hindsight.recall', 'plugins.list', 'plugins.inventory', 'providers.list', 'settings.get', 'settings.projectModel.get',
  'settings.folderModel.get', 'project.handoff.latest', 'project.work', 'paperclip.watch', 'git.info', 'git.worktree.list', 'git.worktree.setup', 'providers.cli.status',
  'providers.secret.status', 'chat.defaults', 'project.tasks.list', 'project.templates.list', 'project.decisions.list', 'project.activity.list', 'project.activity.query',
  'project.members.list', 'project.team.lead', 'project.team.settings', 'project.chats.preview', 'project.sources.list', 'project.preview', 'project.stats',
  'artifacts.canvas.list', 'artifacts.canvas.get', 'artifacts.canvas.versions',
  'artifacts.canvas.version', 'artifacts.sideChat.list', 'artifacts.read', 'goals.list', 'goals.get', 'mailbox.list', 'mailbox.get', 'stashes.list',
  'models.policy.get', 'models.usage.chat', 'models.usage.project', 'memory.status', 'memory.config.get', 'memory.directives.list', 'memory.deletes.list',
  'memory.models.list', 'memory.models.preview', 'memory.recall.preview', 'memory.bank.preview', 'memory.import.preview', 'setup.status', 'setup.progress',
  'sandbox.chatEnvironment.get', 'sandbox.changes', 'sandbox.fileDiff', 'terminalAccess.get', 'import.sources', 'import.list', 'import.preview',
  'automations.monitoring', 'automations.settings.get', 'automations.list', 'automations.runs', 'automations.preview', 'attachments.list', 'attachments.preview', 'attachments.info', 'attachments.read',
  'attachments.asset', 'attachments.document', 'attachments.workbook', 'files.list', 'files.search', 'files.read', 'files.asset', 'files.document',
  'files.workbook', 'files.annotations.list', 'files.runActions.list', 'files.external.inspect', 'extensions.sources.list', 'extensions.catalog',
  'extensions.inventory', 'extensions.review', 'extensions.installed', 'extensions.enablement.list', 'extensions.skills.read', 'ci.repair.list',
  'github.repo', 'github.repo.labels', 'github.repo.authors', 'github.pr.search', 'github.pr.get', 'github.pr.mergeRules', 'github.pr.activity', 'github.pr.candidates', 'github.issue.summary', 'github.issue.search', 'github.issue.get', 'github.issue.comments', 'github.issue.candidates', 'chat.links.list', 'chat.links.byTarget', 'github.pr.checks', 'github.pr.files', 'github.pr.threads', 'github.pr.conversation',
  'github.pr.commits', 'github.pr.commitFiles', 'github.pr.viewed', 'github.pr.pendingReview', 'subagents.transcript',
  'subagents.capabilities', 'review.baselines', 'review.changes', 'review.fileDiff', 'review.recordedFile', 'review.marks', 'chat.search', 'chat.export', 'chat.select',
  'chat.contextTelemetry', 'chat.editOptions', 'chat.editRestorePreview', 'paperclip.config.get', 'paperclip.signin.status', 'paperclip.snapshot', 'paperclip.list', 'paperclip.badge',
  'paperclip.ledger', 'paperclip.dashboard', 'paperclip.memory', 'paperclip.task', 'paperclip.inbox.dismissed', 'paperclip.import.plan', 'project.list',
  'project.export', 'project.events', 'project.handoff.build', 'git.log', 'git.commitDetail', 'git.compare', 'git.refDiff', 'git.blame', 'git.branches',
  'git.headMessage', 'git.conflicts', 'git.conflictFile', 'git.diff', 'git.pullRequests', 'git.compareUrl', 'settings.export', 'settings.diagnostics',
  'settings.storage', 'settings.storage.preview', 'settings.terminalShells', 'providers.identity', 'providers.usage', 'providers.diagnose',
  'providers.accounts.list', 'memory.browse', 'memory.counts', 'memory.observations', 'memory.jobs', 'memory.archives', 'memory.engine', 'memory.offers', 'memory.export',
  'goals.budget', 'models.usage.chat',
]);

/** Writes whose last word looks like a read (a status is set, not read). */
const WRITE_EXACT = new Set(['chat.links.add', 'chat.links.remove', 'chat.links.migrate', 'work.outputs.status', 'project.templates.save', 'project.templates.delete']);

export function classifyCommand(command: string): CommandClass | null {
  if (command.startsWith('server.')) return null; // server.* is dispatched by the server itself, never the runtime
  if (!isCommandName(command)) return null;
  if (DESKTOP_EXACT.has(command) || DESKTOP_PREFIX.some(p => command.startsWith(p))) return 'desktop';
  if (HOST_EXACT.has(command) || HOST_PREFIX.some(p => command.startsWith(p))) return 'host';
  if (WRITE_EXACT.has(command)) return 'write';
  if (READ_EXACT.has(command)) return 'read';
  const tail = command.slice(command.lastIndexOf('.') + 1);
  if (READ_TAIL.has(tail) && !/\.(set|add|create|delete|remove|update|start|run|send)$/.test(command)) return 'read';
  return 'write';
}

const CLASS_MIN: Record<Exclude<CommandClass, 'desktop'>, OrgRole> = { read: 'viewer', write: 'member', host: 'admin' };
export function minimumRole(cls: CommandClass): OrgRole | null { return cls === 'desktop' ? null : CLASS_MIN[cls]; }

export class PolicyError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message); this.name = 'PolicyError'; }
}

export interface TeamPolicy { personalAgents: boolean; showModelControls: boolean }
export const TEAM_POLICY_KEY = 'team.policy';
export function parseTeamPolicyInput(i: Record<string, unknown>): TeamPolicy {
  if (Object.keys(i).length !== 2 || typeof i.personalAgents !== 'boolean' || typeof i.showModelControls !== 'boolean')
    throw new PolicyError('Choose both personal agents and model controls.', 400, 'bad-input');
  return { personalAgents: i.personalAgents, showModelControls: i.showModelControls };
}

export async function readTeamPolicy(store: ServerStore): Promise<TeamPolicy> {
  const raw = await store.meta(TEAM_POLICY_KEY);
  if (raw) {
    try { return parseTeamPolicyInput(JSON.parse(raw)); } catch { /* An administrator can repair a malformed row. */ }
  }
  return { personalAgents: false, showModelControls: false };
}

const MODEL_CONTROL = /^(providers\.list|models\.policy\.get|chat\.(selectProvider|fallbacks|setFast)|settings\.(projectModel|folderModel)\.(get|set))$/;
export function checkTeamCommand(policy: TeamPolicy, admin: boolean, name: string, input: Record<string, unknown>) {
  if (input.actor !== undefined || input.asUserId !== undefined || input.principal !== undefined)
    throw new PolicyError('Changes are recorded as the signed-in person.', 403, 'forbidden');
  if (!policy.personalAgents && (input.assistantName !== undefined || input.assistantAvatar !== undefined || input.assistantInstructions !== undefined))
    throw new PolicyError('Personal agents are turned off for this team.', 403, 'forbidden');
  if (admin) return;
  if (name.startsWith('providers.') && (name !== 'providers.list' || input.rescan === true))
    throw new PolicyError('Only administrators can inspect provider accounts.', 403, 'forbidden');
  if (!policy.showModelControls && (MODEL_CONTROL.test(name) || input.model !== undefined || input.providerId !== undefined || input.fallbacks !== undefined))
    throw new PolicyError('Your team manages model choices.', 403, 'forbidden');
}

const DESKTOP_LABEL: Array<[RegExp, string]> = [
  [/^browser\./, 'The built-in browser'], [/^terminal\.|^processes\.|^setup\.openTerminal/, 'Terminals and host commands'],
  [/^computer\./, 'Computer use and scoped computers'], [/^updates\./, 'App updates'], [/contextMenu$/, 'Native menus'],
  [/pick|saveCopy|export\.file/, 'Native file dialogs'], [/^files\.native/, 'Quick Look previews'], [/reveal|openWith|openFolderWith/, 'Opening files in other apps'],
];
export const desktopOnlyMessage = (command: string) =>
  `Desktop only: ${(DESKTOP_LABEL.find(([re]) => re.test(command))?.[1] ?? 'This action')} is available in the Muster desktop app, not on Muster Server.`;

/** Throws a PolicyError unless `role` may run `command`. Returns the command class. */
export function authorizeCommand(command: unknown, role: OrgRole): CommandClass {
  if (typeof command !== 'string' || command.length > 120) throw new PolicyError('Unknown command.', 400, 'unknown-command');
  const cls = classifyCommand(command);
  if (!cls) throw new PolicyError(`Unknown command "${command}".`, 400, 'unknown-command');
  if (cls === 'desktop') throw new PolicyError(desktopOnlyMessage(command), 501, 'desktop-only');
  const min = minimumRole(cls)!;
  if (ROLE_RANK[role] < ROLE_RANK[min]) throw new PolicyError(`Your role (${role}) cannot run ${command}; it needs ${min} or higher.`, 403, 'forbidden');
  return cls;
}

/**
 * Muster Server web UI: why a control is off for you, in one plain sentence, and what a refusal from the server means.
 *
 * The server is the only enforcer (rpc.ts / access.ts refuse every command a role may not run, whatever this page shows).
 * Nothing here grants anything. It only keeps a person from clicking something that is certain to be refused, and tells them
 * who can help, so no control is silently dead and no raw command name ever reaches the screen.
 *
 * Roles. Organisation: owner, admin, member, viewer. A project adds its own: owner (leads it), editor, viewer.
 */
import {BridgeError} from './bridge.ts';

export type OrgRole = 'owner' | 'admin' | 'member' | 'viewer';
export type ProjectRole = 'owner' | 'editor' | 'viewer';

/** What a hosted page can ask about. Each maps to the server rule that really decides it. */
export type GuardedAction =
  | 'create-project'   // member or higher
  | 'edit-project'     // project owner (rename, settings, members)
  | 'add-ticket'       // editor or higher on the project
  | 'comment'          // editor or higher on the project
  | 'talk-to-lead'     // editor or higher on the project: the lead only proposes, but a turn costs money
  | 'apply-plan'       // project owner: it creates tickets and starts workers
  | 'dismiss-plan'     // editor or higher on the project
  | 'ticket-status'    // never by hand on a shared ticket: a reviewer decides
  | 'invite-people'    // admin
  | 'manage-workers'   // admin
  | 'add-folder';      // not on a server: folders live on the server's own machine

export interface RoleView { orgRole: OrgRole | null; projectRole: ProjectRole | null }
export interface Gate { allowed: boolean; /** One sentence, set whenever `allowed` is false. */ reason: string | null }

const RANK: Record<OrgRole, number> = {viewer: 0, member: 1, admin: 2, owner: 3};
const isAdmin = (role: OrgRole | null): boolean => role === 'owner' || role === 'admin';
const allow: Gate = {allowed: true, reason: null};
const deny = (reason: string): Gate => ({allowed: false, reason});

export function roleName(view: RoleView): string {
  if (view.orgRole === 'owner') return 'Owner';
  if (view.orgRole === 'admin') return 'Admin';
  if (view.projectRole === 'owner') return 'Project owner';
  if (view.projectRole === 'editor') return 'Editor';
  if (view.orgRole === 'viewer' || view.projectRole === 'viewer') return 'Viewer';
  return view.orgRole === 'member' ? 'Member' : 'Signed in';
}

const EDITOR_ONLY = {'add-ticket': 'add tickets', comment: 'comment', 'talk-to-lead': 'write to the lead', 'dismiss-plan': 'decide on plans'} as const;

/** May this person do `action` here, and if not, why in words they can act on. Admins pass everything the server allows admins. */
export function roleGate(action: GuardedAction, view: RoleView): Gate {
  const admin = isAdmin(view.orgRole);
  const viewer = view.orgRole === 'viewer' || (!admin && view.projectRole === 'viewer');
  switch (action) {
    case 'create-project':
      return view.orgRole && RANK[view.orgRole] >= RANK.member ? allow : deny('Viewers can read your team\'s work but cannot start projects. Ask an admin to make you a member.');
    case 'edit-project':
      if (admin || view.projectRole === 'owner') return allow;
      return deny(viewer ? 'You have view-only access to this project. Ask its owner or an admin to change it.' : 'Only the project\'s owner or an admin can change its settings. Ask them.');
    case 'apply-plan':
      if (admin || view.projectRole === 'owner') return allow;
      return deny(viewer ? 'You have view-only access to this project. Its owner or an admin applies the plan.' : 'Only the project\'s owner or an admin can apply a plan, because it starts work. Ask them.');
    case 'add-ticket':
    case 'comment':
    case 'talk-to-lead':
    case 'dismiss-plan':
      if (admin || view.projectRole === 'owner' || (view.projectRole === 'editor' && view.orgRole !== 'viewer')) return allow;
      return deny(`You have view-only access to this project, so you cannot ${EDITOR_ONLY[action]}. Ask the project owner to make you an editor.`);
    case 'ticket-status':
      return deny('A shared ticket changes status when a reviewer accepts it or sends it back, so it is read-only here.');
    case 'invite-people':
      return admin ? allow : deny('Only admins can invite people. Ask an admin.');
    case 'manage-workers':
      return admin ? allow : deny('Only admins can set up workers. Ask an admin.');
    case 'add-folder':
      return deny('Folders live on the computer the server runs on. Work on shared files through a project instead.');
  }
}

/** The sentence for a control that is off, or undefined when it is on. For `title`/`aria-description`. */
export function reasonFor(action: GuardedAction, view: RoleView): string | undefined {
  return roleGate(action, view).reason ?? undefined;
}

const COMMAND_NOUN: Array<[RegExp, string]> = [
  [/^project\.create$/, 'start a project'],
  [/^project\.tasks\.(add|update|edit|move|delete|reorder)/, 'change tickets'],
  [/^project\.tasks\.(verify|accept|reject|send)/, 'decide on tickets'],
  [/^project\.coordinator\.start/, 'write to the lead'],
  [/^project\.coordinator\./, 'decide on plans'],
  [/^project\.(update|rename|settings|archive|delete)/, 'change this project'],
  [/^project\.(members|team|access)\./, 'change who is on this project'],
  [/^work\./, 'change this'],
  [/^server\.(invites|users)\./, 'manage people'],
  [/^server\.workers\./, 'manage workers'],
];
const nounFor = (command: string): string => COMMAND_NOUN.find(([re]) => re.test(command))?.[1] ?? 'do this';

/**
 * Words for a refusal from the server (HTTP 403, code `forbidden`), or null when `cause` is not one. The server's own sentence
 * names the command ("Your role (viewer) cannot run project.create; it needs member or higher."); a person should read who can help.
 */
export function refusalText(cause: unknown): string | null {
  const error = cause instanceof Error ? cause : null;
  if (!error) return null;
  const forbidden = error instanceof BridgeError ? error.code === 'forbidden' : false;
  const message = error.message;
  const byRole = /^Your role \((owner|admin|member|viewer)\) cannot run ([\w.]+); it needs (\w+) or higher\.?$/.exec(message);
  if (byRole) {
    const [, role, command, needs] = byRole as unknown as [string, OrgRole, string, string];
    const action = nounFor(command);
    return role === 'viewer' ? `Viewers can read but not ${action}. Ask an admin for member access.` : `You need ${needs} access to ${action}. Ask an admin.`;
  }
  if (/^You do not have (write|read) access to this project \(needs project owner\)\.?$/.test(message)) return 'Only the project\'s owner or an admin can change this. Ask them.';
  const writeThrough = /^You do not have write access to the (project|chat|folder) (?:this|it) /.exec(message);
  if (writeThrough) return writeThrough[1] === 'project' ? 'You have view-only access to this project. Ask its owner to make you an editor.' : `You have view-only access to the ${writeThrough[1]} this is in.`;
  const write = /^You do not have write access to this (project|chat|folder|preview)\.?$/.exec(message);
  if (write) return write[1] === 'project' ? 'You have view-only access to this project. Ask its owner to make you an editor.' : `You have view-only access to this ${write[1]}.`;
  const read = /^You do not have read access to this (\w+)\.?$/.exec(message);
  if (read) return `You do not have access to this ${read[1]}. Ask whoever owns it to add you.`;
  const onlyAdmins = /^Only owners and admins can (.+?)\.?$/.exec(message);
  if (onlyAdmins) return `Only admins can ${onlyAdmins[1]}. Ask an admin.`;
  if (forbidden) return 'You do not have permission to do that. Ask an admin or the project owner.';
  return null;
}

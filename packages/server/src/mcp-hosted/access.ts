import type { ServerStore, UserRecord } from '../store/types.ts';

/**
 * The one question every hosted MCP step asks again: may this account use this workspace right now?
 * The user is re-read from the store (never the object a request carried), so a role change, a removed
 * account or a revoked workspace grant takes effect on the very next step. Viewers never qualify:
 * a connected service can change data, so discovery and calls need write access like any other tool.
 */
export async function liveUser(store: ServerStore, user: UserRecord): Promise<UserRecord> {
  const current = await store.userById(user.id);
  if (!current || current.status !== 'active') throw new Error('You do not have access to this workspace.');
  return current;
}

export async function assertWorkspaceAccess(store: ServerStore, user: UserRecord, workspace: string): Promise<UserRecord> {
  const current = await liveUser(store, user);
  if (!workspace || workspace.length > 128) throw new Error('You do not have access to this workspace.');
  if (current.role === 'owner' || current.role === 'admin') return current;
  if (current.role === 'member' && (await store.projectAccessFor(current.id)).some(g => g.projectId === workspace && (g.role === 'owner' || g.role === 'editor'))) return current;
  throw new Error('You do not have access to this workspace.');
}

export async function assertAdmin(store: ServerStore, user: UserRecord): Promise<UserRecord> {
  const current = await liveUser(store, user);
  if (current.role !== 'owner' && current.role !== 'admin') throw new Error('Only admins can do this.');
  return current;
}

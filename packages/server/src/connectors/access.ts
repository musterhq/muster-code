import type { ConnectorRecord, IdentityLinkRecord, ServerStore, UserRecord } from '../store/types.ts';
import { route } from './router.ts';
import type { InboundMessage } from './types.ts';

// One ServerStore per organisation. Never look up the old conversation-only keys:
// those chats may contain messages from more than one linked account.
export function threadKey(c: ConnectorRecord, link: IdentityLinkRecord, projectId: string, m: InboundMessage) {
  return JSON.stringify(['linked-v1', c.id, c.updatedAt, projectId, link.userId, link.externalId,
    link.createdAt, m.conversation.kind, m.conversation.id, m.conversation.threadId ?? null]);
}

export async function canWrite(store: ServerStore, c: ConnectorRecord, user: UserRecord, projectId: string) {
  if (!c.enabled || user.status !== 'active' || !projectId) return false;
  if (c.scope === 'user' && c.ownerUserId !== user.id) return false;
  if (c.scope === 'project' && c.projectId !== projectId) return false;
  if (user.role === 'admin' || user.role === 'owner') return true;
  return user.role === 'member' && (await store.projectAccessFor(user.id)).some(g =>
    g.projectId === projectId && (g.role === 'owner' || g.role === 'editor'));
}

/** A long turn does not reserve access. Resolve the link, account and route again at delivery. */
export async function stillGranted(store: ServerStore, c: ConnectorRecord, link: IdentityLinkRecord,
  m: InboundMessage, projectId: string, ruleId: string | null) {
  const [current, binding, user, rules] = await Promise.all([
    store.connector(c.id), store.linkFor(c.id, m.externalUserId), store.userById(link.userId), store.rules(c.id),
  ]);
  if (!current || current.updatedAt !== c.updatedAt || !user || binding?.userId !== link.userId ||
      binding.createdAt !== link.createdAt) return false;
  const target = route(current, rules, m);
  return target?.ruleId === ruleId && target.action.projectId === projectId && canWrite(store, current, user, projectId);
}

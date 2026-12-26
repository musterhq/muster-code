/** A reply alert opens the reply it is about. The notification carries only two opaque ids (never text), the body stays generic,
 * and a tap only resolves against a computer this phone is still paired with, so an id from anywhere else opens nothing.
 * Whether the chat exists for this person is still decided by that computer's own session, not by the phone. */
const SAFE_ID = /^[A-Za-z0-9._:-]{1,128}$/;
export interface AlertTarget { chatId: string; computer: string }
export interface AlertRoute { pathname: '/chat/[id]'; params: { id: string; computer: string } }

export function alertData(target?: AlertTarget): { kind: 'agent-reply'; chatId?: string; computer?: string } {
  if (target && SAFE_ID.test(target.chatId) && SAFE_ID.test(target.computer)) return { kind: 'agent-reply', chatId: target.chatId, computer: target.computer };
  return { kind: 'agent-reply' };
}

export function resolveAlertTarget(data: unknown, computers: readonly { id: string; path: string }[]): AlertRoute | null {
  if (!data || typeof data !== 'object') return null;
  const { kind, chatId, computer } = data as Record<string, unknown>;
  if (kind !== 'agent-reply' || typeof chatId !== 'string' || typeof computer !== 'string' || !SAFE_ID.test(chatId) || !SAFE_ID.test(computer)) return null;
  const host = computers.find(c => c.id === computer);
  if (!host || host.path === 'revoked') return null;
  return { pathname: '/chat/[id]', params: { id: chatId, computer: host.id } };
}

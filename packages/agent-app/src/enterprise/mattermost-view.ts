export function postTime(creation: unknown) {
  if (creation === null || creation === undefined || creation === '') return undefined;
  const when = new Date(Number(creation));
  return Number.isFinite(when.getTime()) ? when : undefined;
}

export function feedKey(workspace: string, open: boolean, channel: string, root: string) {
  return JSON.stringify([workspace, open, channel, root]);
}

type Slot = { current: string | undefined };
type Scope = { current: string };
type SendHooks = { sent: () => void; failed: () => void; settled: () => void };

export async function scopedSend(sending: Slot, current: Scope, at: string, run: () => Promise<unknown>, hooks: SendHooks) {
  if (sending.current === at) return false;
  sending.current = at;
  try {
    await run();
    if (current.current === at) hooks.sent();
  } catch {
    if (current.current === at) hooks.failed();
  } finally {
    if (sending.current === at) sending.current = undefined;
    if (current.current === at) hooks.settled();
  }
  return true;
}

export const PAGE = 30;
type KeySlot = { current: string | undefined };

export function draftKey(slot: KeySlot) {
  if (!slot.current) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    slot.current = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  return slot.current;
}

export function channelLabel(item: { id?: unknown; title?: unknown; unread?: unknown }) {
  const unread = Number(item.unread);
  return '#' + String(item.title ?? '') + (Number.isInteger(unread) && unread > 0 ? ' · ' + unread + ' unread' : '');
}

export function olderBefore(rows: Array<{ id?: unknown }>, thread: boolean) {
  return !thread && rows.length >= PAGE && rows[rows.length - 1]?.id ? String(rows[rows.length - 1].id) : '';
}

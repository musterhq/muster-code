import {useSyncExternalStore} from 'react';

/** Whether the machine itself has a network, from the browser's online/offline events. It is separate from the runtime transport
 *  (connectionHealth.ts): a laptop on a plane has a perfectly healthy runtime and no way to reach a hosted server or a model provider. */
let online = typeof navigator === 'undefined' || navigator.onLine !== false;
const listeners = new Set<() => void>();
const set = (next: boolean) => { if (next === online) return; online = next; for (const listener of listeners) listener(); };
let wired = false;
function wire(): void {
  if (wired || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  wired = true;
  window.addEventListener('offline', () => set(false));
  window.addEventListener('online', () => set(true));
}
export const isOnline = (): boolean => online;
export function useOnline(): boolean {
  wire();
  return useSyncExternalStore(listener => { wire(); listeners.add(listener); return () => { listeners.delete(listener); }; }, isOnline, () => true);
}

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { chatHistory, getState, loadEarlierTimeline, loadTimelineDigest, olderHistory, subscribeStore, type AppState } from './store';
import type { TimelineItem } from '../shared/protocol';

export function useStore(): AppState {
  return useSyncExternalStore(subscribeStore, getState);
}

/** Select a stable stored value; do not allocate an object in the selector. */
export function useStoreSelector<T>(select:(state:AppState)=>T):T {
  return useSyncExternalStore(subscribeStore,()=>select(getState()));
}

/**
 * Subscribe to a few top-level store keys. The returned object keeps its identity until one of
 * those keys changes (Object.is), so a keystroke (`composerDrafts`) or a timeline patch
 * (`timelines`) only re-renders the components that actually read it.
 */
export function useStoreSlice<K extends keyof AppState>(...keys:K[]):Pick<AppState,K> {
  const last=useRef<Pick<AppState,K>|null>(null);
  return useSyncExternalStore(subscribeStore,()=>{
    const state=getState(),prev=last.current;
    if(prev&&keys.every(key=>Object.is(prev[key],state[key])))return prev;
    const next={} as Pick<AppState,K>;
    for(const key of keys)next[key]=state[key];
    last.current=next;
    return next;
  });
}

/** A view that summarizes a whole chat (its subagents, every edit of a file) asks for the older rows a long chat opened
 *  without. Opening the chat itself never does: it starts on the latest page. */
export function useWholeTimeline(chatId: string | null | undefined): void {
  const earlier = useStoreSelector(state => chatId ? state.timelineEarlier[chatId] : undefined);
  useEffect(() => { if (chatId && earlier === 'more') void loadEarlierTimeline(chatId, {all: true}); }, [chatId, earlier]);
}

/** #1245: a view that summarizes a whole chat (the Summary card, the composer's message history, the turn list, the import
 *  banner) asks for the digest of the rows above a long chat's loaded page. Nothing is shown for it: the view simply
 *  reads the whole chat, as before. */
export function useTimelineDigest(chatId: string | null | undefined): void {
  const missing = useStoreSelector(state => Boolean(chatId && state.timelineEarlier[chatId] && !state.timelineDigests[chatId]));
  useEffect(() => { if (chatId && missing) void loadTimelineDigest(chatId); }, [chatId, missing]);
}
const NO_ITEMS: readonly TimelineItem[] = [];
/** The whole chat for a view that summarizes it: the loaded rows, preceded by the digest of the older ones. */
export function useChatHistory(chatId: string | null | undefined): readonly TimelineItem[] {
  useTimelineDigest(chatId);
  return useStoreSelector(state => chatId ? chatHistory(state, chatId) : NO_ITEMS);
}
/** The digest rows above what a long chat holds now (empty once the whole history is loaded). */
export function useOlderHistory(chatId: string | null | undefined): readonly TimelineItem[] {
  useTimelineDigest(chatId);
  return useStoreSelector(state => chatId ? olderHistory(state, chatId) : NO_ITEMS);
}

import {useCallback, useEffect, useRef, useState} from 'react';
import type {Chat, FastStatusReport} from '../shared/protocol';
import type {FastCredits, FastTier} from '../shared/fast-mode';
import {invoke} from './bridge';
import {getState} from './store';
import {useStoreSelector} from './useStore';

/**
 * #920: the composer's side of Fast mode. A chat's choice is kept here so it survives a restart (the runtime holds it
 * only while it runs), and it is sent with each message, so the runtime always follows what the composer shows. Nothing
 * here decides whether Fast is used: the runtime does, from the selected account's own credits, when the message is sent.
 */
const FAST_KEY = 'muster.composer.fast.v1';
type Choices = Record<string, boolean>;
let memory: Choices | null = null;

function read(): Choices {
  if (memory) return memory;
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(FAST_KEY) ?? 'null');
    memory = value && typeof value === 'object' && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean')) : {};
  } catch { memory = {}; }
  return memory;
}
function write(next: Choices): void {
  memory = next;
  try { window.localStorage.setItem(FAST_KEY, JSON.stringify(next)); } catch { /* The choice stays for this session only. */ }
}
/** The chat's own Fast choice, or undefined while it has made none (the Settings default applies). */
export function storedFast(chatId: string): boolean | undefined { return read()[chatId]; }
/** Test seam: forget what was loaded, so the next read goes back to storage. */
export function resetFastMemory(): void { memory = null; }

/** Whether a model's catalog entry lists a faster tier. Read from the provider list, so no request is needed to know. */
export function modelFast(chat: Pick<Chat, 'providerId' | 'model'>): FastTier | undefined {
  return getState().providers.value?.find(provider => provider.id === chat.providerId)?.models.find(model => model.id === chat.model)?.fast;
}

/** How the composer words an account's credits. Rate-limit windows are shown elsewhere; this is only the balance. */
export function creditsLine(credits: FastCredits | undefined): string {
  if (!credits) return 'Credits have not been read yet.';
  if (credits.kind === 'unlimited') return 'Credits: unlimited';
  if (credits.kind === 'none') return 'Credits: none left';
  if (credits.kind === 'balance') return credits.balance ? `Credits: ${credits.balance} left` : 'Credits: available';
  return 'The account did not report its credits.';
}

export interface FastControl {
  /** The model offers a faster tier and the runtime can use it for this chat. False hides every Fast control. */
  tier: FastTier | undefined;
  /** What the next message asks for: the chat's choice, else the Settings default. */
  enabled: boolean;
  /** The runtime's reading of the account, once fetched. Null until then, and when it could not be read. */
  status: FastStatusReport | null;
  /** True while a status read is in flight. */
  reading: boolean;
  /** False when the credit check would send a message at standard speed. True while the account has not been read. */
  willUse: boolean;
  /** Turn Fast on or off for this chat. Rejects if the runtime did not take the choice, leaving the old one. */
  choose(on: boolean): Promise<void>;
  /** The choice to send with a message, or undefined while the chat has made none. */
  explicit: boolean | undefined;
}

type FastChat = Pick<Chat, 'id' | 'providerId' | 'model' | 'status'>;

/**
 * The runtime's reading of the chat's account: its credits, apart from its rate limits, and what a message with Fast on
 * would do. Read only for a model that lists a faster tier (the runtime reads the account for no other) and not more than
 * once in half a minute; read again when the route changes, when a run finishes (credits move) and when `refresh` turns on
 * (the picker opens).
 */
export function useFastStatus(chat: FastChat, watch: boolean, refresh = false): {tier: FastTier | undefined; status: FastStatusReport | null; reading: boolean} {
  const tier = useStoreSelector(state => state.providers.value?.find(provider => provider.id === chat.providerId)?.models.find(model => model.id === chat.model)?.fast);
  const [status, setStatus] = useState<FastStatusReport | null>(null);
  const [reading, setReading] = useState(false);
  const request = useRef(0);
  const wanted = Boolean(tier) && watch;
  const running = chat.status === 'running';
  useEffect(() => {
    if (!wanted) { setStatus(null); setReading(false); return; }
    const mine = ++request.current;
    setReading(true);
    void invoke('chat.fastStatus', {id: chat.id}).then(value => { if (mine === request.current) { setStatus(value ?? null); setReading(false); } },
      () => { if (mine === request.current) { setStatus(null); setReading(false); } });
    return () => { request.current++; };
  }, [wanted, refresh, chat.id, chat.providerId, chat.model, running]);
  return {tier, status, reading};
}

/**
 * The composer's Fast control for one chat. `watch` asks for the account reading (the picker is open); a chat that asked
 * for Fast is always read, so the label can say when Fast is paused.
 */
export function useFast(chat: FastChat, watch: boolean): FastControl {
  const byDefault = useStoreSelector(state => state.settings['chats.fastByDefault'] === true);
  const [choices, setChoices] = useState<Choices>(read);
  const explicit = choices[chat.id];
  const catalogTier = useStoreSelector(state => state.providers.value?.find(provider => provider.id === chat.providerId)?.models.find(model => model.id === chat.model)?.fast);
  const enabled = Boolean(catalogTier) && (explicit ?? byDefault);
  const {status, reading} = useFastStatus(chat, watch || enabled, watch);
  // The runtime holds the choice only while it runs: put the stored one back before the next message needs it.
  useEffect(() => { if (explicit !== undefined) void invoke('chat.setFast', {id: chat.id, fast: explicit}).catch(() => undefined); }, [chat.id, explicit]);
  const choose = useCallback(async (on: boolean) => {
    await invoke('chat.setFast', {id: chat.id, fast: on});
    const next = {...read(), [chat.id]: on};
    write(next);
    setChoices(next);
  }, [chat.id]);
  // The runtime says when it cannot use the tier for this chat (a remote folder, a provider that went away).
  const tier = status && status.supported === false ? undefined : catalogTier;
  return {tier, enabled: enabled && Boolean(tier), status, reading, willUse: enabled && Boolean(tier) && (status ? status.decision?.request === true : true), choose, explicit};
}

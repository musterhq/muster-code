/** The phone's live channel to a hosted Muster Server. Every connection asks for its own single-use ticket first (an authenticated request),
 *  and the socket address carries only that ticket: the long-lived token is never part of an address, a log line or a proxy record.
 *  A dropped socket reconnects with backoff and a fresh ticket; a signed-out phone or an older server without tickets stops cleanly. */
import type {SocketLike} from '../../agent-app/src/shared/mobile/client';
import {backoff} from './connection/reconnect';

export type HostedEventsState = 'connecting' | 'live' | 'down' | 'signed-out' | 'unsupported' | 'stopped';
export interface HostedEventsDeps {
  mint(): Promise<{ticket: string}>;
  address(ticket: string): Promise<string>;
  socket(url: string): SocketLike;
  onEvent(event: Record<string, unknown>): void;
  onState?(state: HostedEventsState): void;
  /** Tests: replace the real timer. */
  delay?(ms: number): Promise<void>;
}

export function startHostedEvents(deps: HostedEventsDeps): {stop(): void} {
  let generation = 0, attempt = 0, current: SocketLike | null = null, stopped = false;
  const delay = deps.delay ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const state = (value: HostedEventsState) => { if (!stopped || value === 'stopped') deps.onState?.(value); };

  const connect = async (): Promise<void> => {
    const mine = ++generation;
    const stale = () => stopped || generation !== mine;
    state('connecting');
    let socket: SocketLike;
    try {
      const {ticket} = await deps.mint();
      if (stale()) return;
      socket = deps.socket(await deps.address(ticket));
    } catch (error) {
      if (stale()) return;
      const code = (error as {code?: string}).code;
      if (code === 'auth') { state('signed-out'); return; }
      if (code === 'unsupported') { state('unsupported'); return; }
      state('down'); await delay(backoff(attempt++)); if (!stale()) void connect(); return;
    }
    if (stale()) { socket.close(); return; }
    current = socket;
    socket.onopen = () => { if (!stale()) { attempt = 0; state('live'); } };
    socket.onmessage = event => {
      if (stale()) return;
      try { const body = JSON.parse(String(event?.data ?? event)); if (body && typeof body === 'object') deps.onEvent(body as Record<string, unknown>); } catch { /* a malformed frame is dropped */ }
    };
    const closed = () => {
      if (stale() || current !== socket) return;
      current = null; state('down');
      void delay(backoff(attempt++)).then(() => { if (!stale()) void connect(); });
    };
    socket.onclose = closed; socket.onerror = closed;
  };
  void connect();
  return {stop() { stopped = true; generation++; current?.close(); current = null; deps.onState?.('stopped'); }};
}

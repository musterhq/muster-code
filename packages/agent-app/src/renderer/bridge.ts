import type { AgentBridge, AgentEvent, Commands } from '../shared/protocol';
import { isTransportFailure, markTransportOffline, recordTransport } from './connectionHealth.ts';

/**
 * Single access point to the preload bridge. Every capability shown in the UI
 * must route through here; absence of the bridge renders an explicit
 * "runtime unavailable" surface rather than fake behavior.
 */
export function getBridge(): AgentBridge | null {
  return typeof window !== 'undefined' && window.muster ? window.muster : null;
}

export class BridgeError extends Error {
  /** The runtime's own error code when it sent one ('forbidden' from a hosted server's role check). */
  readonly code?: string;
  constructor(
    readonly command: string,
    cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = 'BridgeError';
    const code = (cause as {code?: unknown} | null)?.code;
    if (typeof code === 'string') this.code = code;
  }
}

export async function invoke<K extends keyof Commands>(
  command: K,
  input: Commands[K]['input'],
): Promise<Commands[K]['output']> {
  const bridge = getBridge();
  if (!bridge) { markTransportOffline('Agent runtime is not connected'); throw new BridgeError(command, 'Agent runtime is not connected'); }
  try {
    const result = await bridge.invoke(command, input);
    recordTransport({ok: true});
    return result;
  } catch (cause) {
    // A rejection may quote its input. Keep that out of transport history and
    // notices, without losing the distinction between command and channel errors.
    if (command === 'question.respond' || command === 'project.secrets.save' || command === 'secret.answer') {
      if (isTransportFailure(cause)) {
        const message = 'IPC connection interrupted. Check the request before retrying.';
        recordTransport({ok: false, error: message});
        throw new BridgeError(command, message);
      }
      throw new BridgeError(command, command === 'project.secrets.save' ? 'Could not save this key.' : 'The answer was not accepted.');
    }
    // PER-14: only channel failures change transport health; a command's own error does not.
    recordTransport({ok: false, error: cause});
    throw new BridgeError(command, cause);
  }
}

export function subscribe(listener: (event: AgentEvent) => void): () => void {
  const bridge = getBridge();
  if (!bridge) return () => {};
  return bridge.subscribe(listener);
}

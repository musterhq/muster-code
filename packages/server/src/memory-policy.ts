import { AsyncLocalStorage } from 'node:async_hooks';
import type { ServerStore } from './store/types.ts';
import { PolicyError } from './policy.ts';

const engines = ['auto', 'local', 'hindsight', 'off'] as const;
type Engine = typeof engines[number];
export function memoryEngine(value: unknown): Engine {
  if (!engines.some(e => e === value)) throw new PolicyError('Unknown memory engine.', 400, 'bad-input');
  return value as Engine;
}

export async function memoryPreferences(store: ServerStore, id: string) {
  const [raw, choice] = await Promise.all([store.meta('memory.policy'), store.meta(`memory.account:${id}`)]);
  const policy = raw === null ? { engine: 'auto', locked: false } : JSON.parse(raw);
  if (typeof policy.locked !== 'boolean') throw new Error('Invalid memory policy.');
  const engine = memoryEngine(policy.engine), account = choice ? memoryEngine(choice) : null;
  return { engine, locked: policy.locked as boolean, account, effective: policy.locked ? engine : account ?? engine };
}

// Not part of the wire protocol: renderer-supplied ids and scopes cannot select another account.
export const memoryAccess = new AsyncLocalStorage<{ account: string; engine: Engine }>();
export function checkMemoryCommand(command: string, engine: Engine) {
  if (!/^(memory|hindsight)\./.test(command)) return;
  if (command === 'memory.config.get' || command === 'memory.config.set') return;
  if (engine === 'off') throw new PolicyError('Memory is disabled.', 403, 'forbidden');
  if (engine === 'local' && /^(hindsight\.|memory\.(recall$|reflect|config\.test|engine|document\.|deletes\.retry))/.test(command)) {
    throw new PolicyError('This account uses local memory only.', 403, 'forbidden');
  }
  // These desktop operations use a process-wide archive/offer index, not an account scope.
  if (/^memory\.(archives|export|import\.|offers|offer\.|share|bank\.)/.test(command)) throw new PolicyError('This operation needs a private desktop memory store.', 403, 'forbidden');
}

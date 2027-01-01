import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import type { Snapshot } from '../../agent-app/src/shared/protocol.ts';
import type { AccessView } from './access.ts';
import type { ServerStore } from './store/types.ts';
import { PolicyError } from './policy.ts';

export const engines = ['auto', 'local', 'hindsight', 'off'] as const;
export type Engine = typeof engines[number];
export function memoryEngine(value: unknown): Engine {
  if (!engines.some(e => e === value)) throw new PolicyError('Unknown memory engine.', 400, 'bad-input');
  return value as Engine;
}

export async function memoryPreferences(store: ServerStore, id: string) {
  const [raw, choice] = await Promise.all([store.meta('memory.policy'), store.meta(`memory.account:${id}`)]);
  const policy = raw === null ? { engine: 'auto', locked: false } : JSON.parse(raw);
  if (typeof policy.locked !== 'boolean') throw new Error('Invalid memory policy.');
  const engine = memoryEngine(policy.engine), account = choice ? memoryEngine(choice) : null;
  const effective: Engine = engine === 'off' || account === 'off' ? 'off' : policy.locked ? engine : account ?? engine;
  return { engine, locked: policy.locked as boolean, account, effective };
}

export async function workspaceMemory(store: ServerStore, id: string, engine: Engine) {
  const raw = await store.meta(`memory.workspace:${id}`);
  if (raw && raw !== 'local' && raw !== 'off') throw new Error('Invalid workspace memory policy.');
  const restriction = raw || null;
  return { restriction, effective: (engine === 'off' ? engine : restriction ?? engine) as Engine };
}

export function memoryTarget(view: AccessView, snapshot: Snapshot, name: string, input: unknown) {
  const i = (input ?? {}) as Record<string, unknown>;
  const direct = /^(memory|hindsight)\./.test(name);
  const chatId = typeof i.chatId === 'string' ? i.chatId : name.startsWith('chat.') && typeof i.id === 'string' ? i.id : undefined;
  const chat = chatId && snapshot.chats.find(c => c.id === chatId);
  let projectId = typeof i.projectId === 'string' ? i.projectId : undefined;
  if (chat) {
    if (direct && projectId && chat.projectId !== projectId) deny();
    projectId = chat.projectId;
  }
  // A command over several scopes (memory.counts) checks each one like a single folderId.
  if (direct && i.folderIds !== undefined && (!Array.isArray(i.folderIds) || i.folderIds.some(id => typeof id !== 'string'))) deny();
  const folderIds = [i.folderId, ...(direct && Array.isArray(i.folderIds) ? i.folderIds : [])].filter((id): id is string => typeof id === 'string' && id !== '');
  for (const folderId of direct ? folderIds : []) {
    if (folderId.startsWith('project:')) {
      const id = folderId.slice(8);
      if (!id || (projectId && projectId !== id)) deny();
      projectId = id;
    } else {
      const matches = snapshot.projects.filter(p => p.folderIds.includes(folderId));
      if (projectId ? !matches.some(p => p.id === projectId) : matches.length > 1) deny();
      projectId ??= matches[0]?.id;
    }
  }
  if (direct && projectId && (!snapshot.projects.some(p => p.id === projectId) || (!view.all && !view.projects.has(projectId)))) deny();
  if (direct && name.startsWith('memory.config.') && !view.all) throw new PolicyError('Only administrators can configure memory.',403,'forbidden');
  return {projectId, chatId};
}
function deny(): never { throw new PolicyError('Choose an accessible workspace for this memory.',403,'forbidden'); }
export function privateAccount(tenant: string, project: string | undefined, actor: string) {
  return createHash('sha256').update(JSON.stringify([tenant, project ?? null, actor])).digest('hex');
}

// Not part of the wire protocol: renderer-supplied ids and scopes cannot select another account.
export const memoryAccess = new AsyncLocalStorage<{ account: string; engine: Engine; projectId?: string; team?: string;
  valid?(chatId?:string, projectId?:string):Promise<boolean> }>();
export function checkMemoryCommand(command: string, engine: Engine) {
  if (!/^(memory|hindsight)\./.test(command)) return;
  if (command === 'memory.config.get' || command === 'memory.config.set') return;
  if (engine === 'off') throw new PolicyError('Memory is disabled.', 403, 'forbidden');
  if (engine === 'local' && /^(hindsight\.|memory\.(recall$|reflect|config\.test|engine|document\.|deletes\.retry))/.test(command)) {
    throw new PolicyError('This account uses local memory only.', 403, 'forbidden');
  }
  // These desktop operations use a process-wide archive/offer index or a shared-server bank choice (#1235), not an account scope.
  if (/^memory\.(archives|export|import\.|offers|offer\.|bank\.|scope\.)/.test(command)) throw new PolicyError('This operation needs a private desktop memory store.', 403, 'forbidden');
}

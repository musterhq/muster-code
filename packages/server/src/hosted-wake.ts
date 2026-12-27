import { randomUUID } from 'node:crypto';
import type { AuditLog } from './audit.ts';
import { PolicyError } from './policy.ts';
import type { ServerStore } from './store/types.ts';

/** Prefix of the thread id a connector keeps for a conversation that wakes an always-on agent (there is no chat behind it, only tickets). */
export const HOSTED_WAKE = 'hosted-wake:';
export const isHostedWake = (chatId: string | null | undefined): boolean => typeof chatId === 'string' && chatId.startsWith(HOSTED_WAKE);
export const hostedWakeProject = (chatId: string) => chatId.slice(HOSTED_WAKE.length);

/** What the connector hears back instead of waiting for a chat turn: the work is a ticket on the agent's own computer, reviewed by a person later. */
export const hostedWakeReply = (runId: string): { ok: boolean; text: string } => ({
  ok: runId !== 'refused',
  text: runId === 'held' ? 'Got it. The agent is in quiet hours, so this waits and starts when they end.'
    : runId === 'refused' ? '' : 'Got it. The agent has it on its board; you will see the result in Muster once a person has reviewed it.' });

/** A connector message for a project on PostgreSQL tasks: wake the project's always-on agent (a ticket for its own computer), once per message. */
export async function wakeHosted(store: ServerStore, audit: AuditLog, i: { projectId: string; agentId?: string | null; connectorId: string; actor: string; title: string; text: string; eventId?: string }) {
  const always = store.alwaysOn;
  if (!always) throw new PolicyError('Connector execution is unsupported for PostgreSQL tasks.', 409, 'unsupported');
  const workerId = await always.resolveForConnector(i.projectId, i.connectorId, i.agentId);
  const r = await always.wake({ workerId, source: `connector:${i.connectorId}`, reason: 'A message from a connected chat', dedupeKey: `${i.connectorId}:${i.eventId ?? randomUUID()}`, requester: i.actor, title: i.title, text: i.text });
  await audit.append({ actor: i.actor.startsWith('connector:') ? i.actor : `user:${i.actor}`, action: `agent.wake.${r.duplicate ? 'duplicate' : r.status}`, target: `worker:${workerId}`, detail: { via: 'connector', connectorId: i.connectorId, taskId: r.taskId } });
  if (r.status === 'refused') throw new PolicyError(r.detail ?? 'The agent did not take this wake.', 409, 'refused');
  return { chatId: `${HOSTED_WAKE}${i.projectId}`, runId: r.status, taskId: r.taskId ?? workerId };
}

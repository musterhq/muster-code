import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { skip, workspace } from './worker-harness.ts';

const uuid = () => randomUUID();

// Spec: MUS-SPEC-13-1233E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1233e)
test('Project lifecycle on a PostgreSQL-owned project: the impact preview counts the hosted tickets, delete is refused instead of orphaning them, and archive pauses the workers', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const projectId = await w.project('Finance');
  const lead = await w.person('lead', 'member'); await w.grant(projectId, lead, 'editor');
  const asLead = await w.session('lead');
  const { token, worker } = await w.createWorker('Doc checker', [projectId], { maxActive: 3 });
  const running = await w.add(projectId, asLead, 'Document check: invoice vs purchase order', { id: worker.serviceUserId });
  const waiting = await w.add(projectId, asLead, 'Receiving check: delivery note', { id: worker.serviceUserId });
  const claim = async () => (await w.worker(token, 'worker.claimNext', { requestId: uuid() })).body.value as { phase: string; reason?: string; leaseId?: string; revision?: number; task?: { id: string } };

  // One ticket is being worked on, one waits.
  const lease = await claim();
  assert.equal(lease.phase, 'claimed');
  assert.equal((await w.worker(token, 'worker.ack', { projectId, id: lease.task!.id, revision: lease.revision, leaseId: lease.leaseId, requestId: uuid() })).status, 200);

  // The preview shown before archive or delete must count what the hosted store holds, not the (empty) desktop task table.
  const impact = await w.call('project.preview', { id: projectId }, w.adminSession) as { projectId: string; chats: { total: number }; tasks: { total: number; running: number; open: number; items: { id: string; title: string }[] } };
  assert.equal(impact.projectId, projectId);
  assert.equal(impact.tasks.total, 2); assert.equal(impact.tasks.running, 1); assert.equal(impact.tasks.open, 2);
  assert.deepEqual(impact.tasks.items.map(i => i.id).sort(), [running.id, waiting.id].sort());
  assert.equal(typeof impact.chats.total, 'number', 'the chat half still comes from the desktop runtime');

  // Delete would drop the desktop project while the hosted tickets and worker scope stay behind: refused, nothing changes.
  await assert.rejects(w.call('project.delete', { id: projectId }, w.adminSession), (e: { status?: number; code?: string }) => e.status === 409 && e.code === 'unsupported');
  assert.equal((await w.call('project.tasks.list', { projectId }, w.adminSession) as { items: unknown[] }).items.length, 2);

  // Archive means "task runs are paused": a worker must not pick up more tickets from an archived project, and restore resumes them.
  assert.equal((await w.call('project.archive', { id: projectId }, w.adminSession) as { archived: boolean }).archived, true);
  const paused = await claim();
  assert.equal(paused.phase, 'idle', JSON.stringify(paused));
  assert.equal((await w.task(projectId, waiting.id)).state, 'todo', 'the waiting ticket was not claimed');
  assert.equal((await w.call('project.restore', { id: projectId }, w.adminSession) as { archived: boolean }).archived, false);
  const resumed = await claim();
  assert.equal(resumed.phase, 'claimed', JSON.stringify(resumed));
  assert.equal(resumed.task!.id, waiting.id);
});

/**
 * Cancelling and restarting one shared ticket from the phone: the phone's own client (packages/mobile/src/hostedClient.ts) signed in over HTTP to a
 * real MusterServer on a throwaway PostgreSQL cluster. The server rule is 13-1430D; this proves the phone's sign-in reaches it as its person.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leadServer, PASSWORD, uuid } from './lead-harness.ts';
import { phone } from './phone-client.ts';

const refused = (status: number) => (error: { status?: number; message: string }) => { assert.equal(error.status, status, error.message); return true; };

// Spec: MUS-SPEC-13-1460C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1460c)
test('A phone sign-in cancels and restarts one ticket as its person: the owner and an admin may, an editor, a worker and a token made in Settings are refused', async t => {
  const b = await leadServer(t), projectId = await b.project('Close');
  const runner = await b.worker(projectId, 'runner');
  await b.person('erin', projectId, 'editor'); await b.person('ada', undefined, undefined, 'admin');
  const add = async (title: string) => (await b.ok(b.owner, 'project.tasks.add', { projectId, title, acceptance: '', dependencies: [], owner: { kind: 'user', id: runner.id }, requestId: uuid() })).id as string;
  const first = await add('Collect bank statements'), second = await add('Export general ledger');
  const state = async (id: string) => (await b.tickets(projectId)).find(x => x.id === id)!.state;
  const [owner, ada, erin] = [await phone(b.url, 'owner', PASSWORD), await phone(b.url, 'ada', PASSWORD), await phone(b.url, 'erin', PASSWORD)];

  // The phone reads who may start and stop work from the server itself.
  assert.deepEqual([await owner.workspaceControl(projectId), await ada.workspaceControl(projectId), await erin.workspaceControl(projectId)], [true, true, false]);

  // The editor's phone is refused and nothing changes.
  await assert.rejects(erin.cancelWorkspaceTicket(projectId, first), refused(403));
  assert.equal(await state(first), 'todo');

  // The owner's phone cancels one ticket and restarts it; the other ticket is untouched. The admin's phone may too.
  const cancelled = await owner.cancelWorkspaceTicket(projectId, first);
  assert.equal(cancelled.changed, true);
  assert.deepEqual([await state(first), await state(second)], ['cancelled', 'todo']);
  await assert.rejects(erin.restartWorkspaceTicket(projectId, first), refused(403));
  assert.equal(await state(first), 'cancelled');
  assert.equal((await owner.restartWorkspaceTicket(projectId, first)).changed, true);
  assert.equal(await state(first), 'todo');
  await ada.cancelWorkspaceTicket(projectId, second);
  assert.equal(await state(second), 'cancelled');

  // A worker's credential and a token made in Settings (even one that calls itself a phone) are not a person's phone sign-in.
  const bearer = async (token: string) => (await fetch(`${b.url}/rpc`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ command: 'project.tasks.restart', input: { projectId, taskId: second, requestId: uuid() } }) })).status;
  const settings = await b.ok(b.owner, 'server.tokens.create', { name: 'phone', device: 'phone' });
  for (const token of [runner.token, settings.token as string]) assert.ok([401, 403].includes(await bearer(token)), 'refused');
  assert.equal(await state(second), 'cancelled', 'nothing the refused calls asked for happened');
});

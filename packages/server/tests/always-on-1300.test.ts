/**
 * Always-on agents on a real PostgreSQL cluster (handoff 1222, item 247): a worker is a persistent computer, and these tests drive what wakes it
 * (a connector message, a schedule, a person), what holds it (quiet hours, a spend cap, a wake cap), what it shows, and that a killed computer
 * resumes the same ticket without a second one. The connector is the real registry and the real Slack adapter against the SIMULATED Slack in
 * tests/fakes; the worker is the real runtime with the fake executor. Nothing here is a real Slack workspace, a real model or a real machine.
 */
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { ConnectorRegistry, type TurnRunner } from '../src/connectors/registry.ts';
import { hostedWakeProject, hostedWakeReply, isHostedWake, wakeHosted } from '../src/hosted-wake.ts';
import { createSecretBox, ServerSecrets } from '../src/secret-box.ts';
import type { AgentView } from '../src/store/hosted-always-on.ts';
import { fakeSlack } from './fakes/fake-slack.ts';
import { inProcess, scratch, skip, until, workspace, type Workspace } from './worker-harness.ts';

const SLACK = { botToken: 'xoxb-SIM-bot-token-7f31c9a2', signingSecret: 'SIM-signing-secret-0a9c44d7' };

async function fleet(t: TestContext) {
  const w = await workspace(t);
  const p = await w.project('Ops');
  const made = await w.createWorker('Ops box', [p]);
  const ana = await w.person('ana', 'member'); await w.grant(p, ana, 'editor');
  const ola = await w.person('ola', 'member'); await w.store.setProjectAccess({ projectId: p, userId: ola.id, role: 'owner', memberId: null, grantedBy: w.admin.id, createdAt: '' });
  const vic = await w.person('vic', 'viewer'); await w.grant(p, vic, 'viewer');
  const dan = await w.person('dan', 'member');
  const as = async (u: { username: string }) => w.session(u.username);
  const sessions = { ana: await as(ana), ola: await as(ola), vic: await as(vic), dan: await as(dan) };
  const configure = (extra: Record<string, unknown>, who = w.adminSession) => w.call('server.agents.configure', { projectId: p, workerId: made.worker.id, ...extra }, who) as Promise<{ agents: AgentView[] }>;
  const status = async (who = w.adminSession) => ((await w.call('server.agents.status', { projectId: p }, who)) as { agents: AgentView[] }).agents[0]!;
  const tickets = async () => (await w.db.query(`SELECT task_id::text AS id, actor, (record->>'title') AS title, (record->'owner'->>'id') AS owner FROM hosted_task_history WHERE revision=0 AND project_id=$1 ORDER BY ordinal`, [p])).rows as Array<{ id: string; actor: string; title: string; owner: string }>;
  const usage = async () => (await w.db.query('SELECT count(*)::int AS n, COALESCE(sum(cost_micro),0)::bigint AS micro FROM hosted_task_usage WHERE actor=$1', [made.worker.serviceUserId])).rows[0] as { n: number; micro: string };
  const claim = () => w.worker(made.token, 'worker.claimNext', { requestId: randomUUID() });
  /** Quiet hours that contain the database's now (or not), as HH:MM in UTC. */
  const window = async (inside: boolean) => {
    const r = (await w.db.query(`SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC' ${inside ? '-' : '+'} interval '${inside ? 1 : 3} hours','HH24:MI') AS a, to_char(clock_timestamp() AT TIME ZONE 'UTC' ${inside ? '+' : '+'} interval '${inside ? 1 : 5} hours','HH24:MI') AS b`)).rows[0];
    return { start: r.a as string, end: r.b as string, tz: 'UTC' };
  };
  return { w, p, made, ana, ola, vic, dan, sessions, configure, status, tickets, usage, claim, window };
}
type Fleet = Awaited<ReturnType<typeof fleet>>;

/** A person's request on the agent: a ticket owned by the computer, made with the person's own access. */
const ask = (f: Fleet, title: string, who = f.sessions.ana) => f.w.call('server.agents.wake', { projectId: f.p, workerId: f.made.worker.id, requestId: randomUUID(), title, text: 'Please do this.' }, who) as Promise<{ status: string; duplicate: boolean; taskId: string | null; detail: string | null; heldUntil?: string }>;

// Spec: MUS-SPEC-13-1300A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1300a)
test('SIMULATED Slack wakes a persistent computer: a linked writer\'s message becomes one ticket for it, once, and the computer finishes it', async t => {
  if (skip(t)) return;
  const f = await fleet(t);
  const { w } = f;
  const slack = await fakeSlack({ ...SLACK, appToken: 'xapp-unused', users: { U1: { name: 'Ana' }, U2: { name: 'Dan' }, U9: { name: 'Zed' } }, channels: { C1: { name: 'ops-oncall', members: 6 } } });
  const secrets = new ServerSecrets(w.store, createSecretBox(randomBytes(32)));
  const runner: TurnRunner = {
    task: i => wakeHosted(w.store, w.audit, i),
    reply: i => wakeHosted(w.store, w.audit, { ...i, title: i.title ?? i.text.slice(0, 120) }),
    wait: async (_chat, _ms, runId) => hostedWakeReply(runId),
    projectExists: async id => id === f.p,
    chatProject: async id => isHostedWake(id) ? hostedWakeProject(id) : null,
  };
  const registry = new ConnectorRegistry({ store: w.store, secrets, audit: w.audit, runner, publicUrl: () => null, log: () => undefined });
  t.after(async () => { await registry.stopAll(); slack.close(); });
  const c = await registry.add(w.admin, { type: 'slack', name: 'slack-ops', mode: 'events', scope: 'org', config: { apiBase: `${slack.base}/api`, defaultProjectId: f.p }, secrets: { botToken: SLACK.botToken, signingSecret: SLACK.signingSecret } });
  await registry.addRule(w.admin, c.id, { match: { channel: 'C1' }, action: { projectId: f.p, mode: 'task' } });
  await registry.link(w.admin, c.id, 'U1', f.ana.id);
  await registry.link(w.admin, c.id, 'U2', f.dan.id); // linked, but has no access to the project
  const hook = (over: Record<string, unknown>) => registry.webhook('slack', c.webhookPublicId, slack.signed(slack.eventCallback(slack.message(over))));
  const sleeping = async () => (await f.tickets()).length;

  // Before anyone turns it on, a message for a project on PostgreSQL tasks has nowhere to go and says so.
  assert.equal((await hook({ ts: '1700000100.000100' })).status, 200);
  await until(async () => (await w.store.connectorEvents(c.id, 100)).some(e => e.status === 'failed' || e.status === 'refused'), 8000, 'the first message to be refused');
  assert.equal(await sleeping(), 0, 'an agent that was never set up to take wakes from this connector gets nothing');

  await f.configure({ connectorIds: [c.id] });
  const msg = { ts: '1700000101.000100' };
  assert.equal((await hook(msg)).status, 200);
  await until(async () => (await sleeping()) === 1, 8000, 'the wake to become a ticket');
  const [ticket] = await f.tickets();
  assert.equal(ticket!.owner, f.made.worker.serviceUserId, 'the ticket belongs to the agent\'s own computer');
  assert.equal(ticket!.actor, f.ana.id, 'made with the linked person\'s own access, not the connector\'s');
  assert.match(String((await w.task(f.p, ticket!.id)).acceptance), /please fix the build/, 'what was asked travels as the ticket\'s acceptance text');
  await until(() => slack.posted.length >= 1, 8000, 'the acknowledgement in the thread');
  assert.match(slack.posted.at(-1)!.text, /on its board/);
  const view = await f.status();
  assert.deepEqual([view.state, view.lastWake?.source, view.lastWake?.reason], ['waiting', `connector:${c.id}`, 'A message from a connected chat'], 'the board says why it woke without quoting the message');
  assert.doesNotMatch(JSON.stringify(view.lastWake), /fix the build/, 'the wake record keeps the reason, not the message');
  assert.equal(view.doingNow?.title, 'please fix the build', 'the ticket (already on the board) is what it is doing');

  // The same message again (a redelivery, a retry with a fresh signature), also after the connector was stopped and started, and as a direct call: still one ticket.
  assert.equal((await hook(msg)).status, 200);
  await registry.setEnabled(w.admin, c.id, false); await registry.setEnabled(w.admin, c.id, true);
  assert.equal((await hook(msg)).status, 200);
  const again = await w.store.alwaysOn!.wake({ workerId: f.made.worker.id, source: `connector:${c.id}`, reason: 'A message from a connected chat', dedupeKey: `${c.id}:${msg.ts}`, requester: f.ana.id, title: 'replay', text: 'replay' });
  assert.deepEqual([again.duplicate, again.taskId], [true, ticket!.id], 'the durable record answers a replay with what the first delivery did');
  await new Promise(r => setTimeout(r, 400));
  assert.equal(await sleeping(), 1);

  // Scope: a stranger who is not linked, a linked person with no project access, and a person who lost access mid-way each start nothing.
  await hook({ ts: '1700000102.000100', user: 'U9' });
  await hook({ ts: '1700000103.000100', user: 'U2' });
  await w.store.setProjectAccess({ projectId: f.p, userId: f.ana.id, role: 'viewer', memberId: null, grantedBy: w.admin.id, createdAt: '' });
  await hook({ ts: '1700000104.000100' });
  await new Promise(r => setTimeout(r, 500));
  assert.equal(await sleeping(), 1, 'unlinked, no access and lost access wake nothing');
  await w.store.setProjectAccess({ projectId: f.p, userId: f.ana.id, role: 'editor', memberId: null, grantedBy: w.admin.id, createdAt: '' });

  // A connector this agent was not told to take wakes from cannot reach it, even for a linked writer.
  await f.configure({ connectorIds: ['some-other-connector'] });
  await hook({ ts: '1700000105.000100' });
  await new Promise(r => setTimeout(r, 500));
  assert.equal(await sleeping(), 1, 'a connector outside the agent\'s list reaches nothing');

  // The computer picks it up and finishes it; a person still has to review it.
  const dir = scratch(t);
  const run = inProcess(w, f.made.token, dir);
  assert.equal(await run.runtime.run(), 'idle');
  const done = await w.task(f.p, ticket!.id);
  assert.equal(done.state, 'review', 'the work waits for a human decision');
  assert.ok(done.evidence.some(e => /Completed/.test(e)));
  assert.equal((await f.status()).state, 'sleeping', 'nothing left to do: asleep');
});

// Spec: MUS-SPEC-13-1300B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1300b)
test('a schedule wakes the computer once per slot, once across servers, and a long outage fires once and not a flood', async t => {
  if (skip(t)) return;
  const f = await fleet(t);
  const { w } = f;
  await assert.rejects(() => f.configure({ schedule: { everySeconds: 5, title: 'x' } }), (e: any) => e.status === 400, 'a schedule is at least a minute apart');
  const set = await f.configure({ schedule: { everySeconds: 3600, title: 'Morning check', text: 'Look at the overnight failures.' } });
  assert.equal(set.agents[0]!.nextWake?.reason, 'schedule');
  assert.equal(await w.store.alwaysOn!.tick().then(r => r.scheduled), 0, 'nothing is due yet');
  const due = (interval: string) => w.db.query(`UPDATE hosted_agent_wake SET next_wake_at=clock_timestamp()-interval '${interval}' WHERE worker_id=$1`, [f.made.worker.id]);

  await due('5 seconds');
  const results = await Promise.all([1, 2, 3, 4].map(() => w.store.alwaysOn!.tick()));
  assert.equal(results.reduce((n, r) => n + r.scheduled, 0), 1, 'four servers ticking at once: the slot goes out once');
  assert.deepEqual((await f.tickets()).map(x => [x.title, x.owner, x.actor]), [['Morning check', f.made.worker.serviceUserId, w.admin.id]]);
  const first = await f.status();
  assert.deepEqual([first.lastWake?.source, first.lastWake?.reason, first.state], ['schedule', 'Scheduled wake', 'waiting']);
  const next = Date.parse(first.nextWake!.at) - Date.now();
  assert.ok(next > 3_500_000 && next <= 3_600_000, 'the next wake is an hour away');

  // The server was down for three days: one catch-up wake, then back on the hourly rhythm.
  await due('3 days');
  assert.equal((await w.store.alwaysOn!.tick()).scheduled, 1);
  assert.equal((await w.store.alwaysOn!.tick()).scheduled, 0);
  assert.equal((await f.tickets()).length, 2, 'three days of missed hours made one extra ticket, not seventy-two');

  // The schedule runs with the access of the person who set it: when they lose it, it stops creating work (and says nothing is wrong with the agent).
  await f.configure({ schedule: { everySeconds: 3600, title: 'Evening check' } }, f.sessions.ola);
  await w.store.setProjectAccess({ projectId: f.p, userId: f.ola.id, role: 'viewer', memberId: null, grantedBy: w.admin.id, createdAt: '' });
  await due('1 second');
  const r = await w.store.alwaysOn!.tick();
  assert.deepEqual([r.scheduled, r.skipped], [0, 1]);
  assert.equal((await f.tickets()).length, 2);

  // Pausing or revoking the computer stops its schedule at once.
  await w.store.setProjectAccess({ projectId: f.p, userId: f.ola.id, role: 'owner', memberId: null, grantedBy: w.admin.id, createdAt: '' });
  await w.call('server.workers.pause', { id: f.made.worker.id }, w.adminSession);
  await due('1 second');
  assert.equal((await w.store.alwaysOn!.tick()).scheduled, 0);
  assert.equal((await f.status()).state, 'paused');
  assert.equal((await f.status()).nextWake, null, 'a paused computer shows no next wake');
});

// Spec: MUS-SPEC-13-1300C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1300c)
test('an idle computer sleeps and costs nothing; quiet hours hold wakes and release them once; a spend cap and a wake cap stop new work', async t => {
  if (skip(t)) return;
  const f = await fleet(t);
  const { w } = f;
  const idle = await f.status();
  assert.deepEqual([idle.state, idle.doingNow, idle.cost.todayMicro, idle.cost.totalMicro], ['sleeping', null, 0, 0]);
  // An idle poll is answered "nothing to do", takes no lease and reports no spend.
  for (let n = 0; n < 3; n++) assert.deepEqual((await f.claim()).body.value.phase, 'idle');
  assert.deepEqual(await f.usage(), { n: 0, micro: '0' });
  assert.equal((await w.db.query('SELECT count(*)::int AS n FROM hosted_task_leases')).rows[0].n, 0);

  // Working costs money, and is shown per agent.
  const work = await ask(f, 'Reconcile invoices [cost:2]');
  assert.equal(work.status, 'ticket');
  const waiting = await f.status();
  assert.deepEqual([waiting.state, waiting.doingNow?.title, waiting.lastWake?.reason], ['waiting', 'Reconcile invoices [cost:2]', 'Asked by ana']);
  const run = inProcess(w, f.made.token, scratch(t));
  await run.runtime.run();
  const spent = await f.status();
  assert.deepEqual([spent.state, spent.cost.todayMicro, spent.cost.totalMicro], ['sleeping', 230_000, 230_000], 'back to sleep, with the one run\'s spend on its record, priced by the server from the tokens (the fake executor claimed $2)');
  const before = await f.usage();
  await inProcess(w, f.made.token, scratch(t)).runtime.run();
  assert.deepEqual(await f.usage(), before, 'sleeping adds nothing to what it has cost');

  // A spend cap: the next wake is refused with the reason, a ticket a person assigned is not started, and raising the cap restores both.
  await f.configure({ dailyCostCapUsd: 0.2 });
  const capped = await f.status();
  assert.equal(capped.state, 'budget');
  const refused = await ask(f, 'One more thing');
  assert.equal(refused.status, 'refused'); assert.match(refused.detail!, /daily spend cap/);
  const assigned = await w.add(f.p, w.adminSession, 'Assigned by a person', { id: f.made.worker.serviceUserId });
  assert.equal((await f.claim()).body.value.reason, 'budget');
  await f.configure({ dailyCostCapUsd: 50 });
  assert.equal((await f.claim()).body.value.phase, 'claimed', 'under the cap again: it takes the assigned ticket');
  assert.equal((await w.task(f.p, assigned.id)).title, 'Assigned by a person');

  // A wake cap.
  await f.configure({ dailyWakeCap: 1 });
  assert.equal((await ask(f, 'Cap test 1')).status, 'refused', 'it has already woken once today');
  const wakes = (await w.db.query(`SELECT status FROM hosted_agent_wakes WHERE worker_id=$1 AND status='ticket'`, [f.made.worker.id])).rowCount;
  assert.equal(wakes, 1, 'a refused wake made no ticket');
  await f.configure({ dailyWakeCap: null });

  // Quiet hours: a wake is held (not lost), nothing is claimed, the page says when it ends, and the wake is released once when they end.
  await w.db.query(`UPDATE hosted_task_leases SET completed=true, expires_at=clock_timestamp()-interval '1 minute'`);
  await f.configure({ quiet: await f.window(true) });
  const quiet = await f.status();
  assert.equal(quiet.state, 'quiet');
  const held = await ask(f, 'Quiet-time request');
  assert.equal(held.status, 'held'); assert.ok(Date.parse(held.heldUntil!) > Date.now());
  assert.equal((await f.claim()).body.value.reason, 'quiet-hours');
  assert.equal((await ask(f, 'Quiet-time request')).duplicate, false, 'a second request is its own wake');
  assert.equal((await f.status()).heldWakes, 2);
  assert.equal((await w.store.alwaysOn!.tick()).released, 0, 'still quiet: nothing is released');
  const countBefore = (await f.tickets()).length;
  await f.configure({ quiet: await f.window(false) });
  assert.deepEqual(await w.store.alwaysOn!.tick().then(r => r.released), 2);
  assert.equal((await w.store.alwaysOn!.tick()).released, 0, 'released once');
  assert.equal((await f.tickets()).length, countBefore + 2);
  assert.equal((await f.status()).heldWakes, 0);
});

// Spec: MUS-SPEC-13-1300D (docs/spec/clauses/13-muster-server.md#mus-spec-13-1300d)
test('a computer killed mid-run resumes the same ticket, and a replayed wake in between makes no second ticket', async t => {
  if (skip(t)) return;
  const f = await fleet(t);
  const { w } = f;
  const key = `slack-event-${randomUUID()}`;
  const wake = () => w.store.alwaysOn!.wake({ workerId: f.made.worker.id, source: 'person', reason: 'Asked by ana', dedupeKey: key, requester: f.ana.id, title: 'Close the books', text: 'Month end.' });
  const first = await wake();
  assert.equal(first.status, 'ticket');

  // The computer takes it and accepts it, then dies.
  const claimed = (await f.claim()).body.value;
  assert.equal(claimed.phase, 'claimed'); assert.equal(claimed.task.id, first.taskId);
  const key2 = { projectId: f.p, id: claimed.task.id, revision: claimed.revision, leaseId: claimed.leaseId };
  assert.equal((await w.worker(f.made.token, 'worker.ack', { ...key2, requestId: randomUUID() })).status, 200);
  assert.equal((await f.status()).state, 'working');
  await w.db.query(`UPDATE hosted_task_leases SET expires_at=clock_timestamp()-interval '31 seconds' WHERE task_id=$1`, [claimed.task.id]);
  const lost = await f.status();
  assert.deepEqual([lost.state, lost.doingNow?.title], ['needs-input', 'Close the books'], 'a person can see it stopped reporting');

  // While it is down the same event is delivered again, and a later wake for new work arrives.
  const replay = await wake();
  assert.deepEqual([replay.duplicate, replay.taskId], [true, first.taskId]);
  const later = await w.store.alwaysOn!.wake({ workerId: f.made.worker.id, source: 'person', reason: 'Asked by ana', dedupeKey: `${key}-new`, requester: f.ana.id, title: 'A different request', text: 'More.' });
  assert.equal(later.duplicate, false);

  // It comes back (a new process, a new claim) and is handed the same ticket again, as run 2, not a new ticket.
  const back = (await f.claim()).body.value;
  assert.deepEqual([back.phase, back.task.id], ['claimed', first.taskId], 'the stalled ticket comes first and is the same one');
  assert.equal((await w.db.query('SELECT count(*)::int AS n FROM hosted_task_retries WHERE task_id=$1', [first.taskId])).rows[0].n, 1);
  const key3 = { projectId: f.p, id: back.task.id, revision: back.revision, leaseId: back.leaseId };
  await w.worker(f.made.token, 'worker.ack', { ...key3, requestId: randomUUID() });
  assert.equal((await w.worker(f.made.token, 'worker.complete', { ...key3, requestId: randomUUID(), entries: ['Completed: Close the books', 'Checked 46 received, 4 outstanding.'] })).status, 200);
  const titles = (await f.tickets()).map(x => x.title);
  assert.deepEqual(titles.sort(), ['A different request', 'Close the books'], 'two requests, two tickets: the kill and the replay added none');
  assert.equal((await w.task(f.p, first.taskId!)).state, 'review');
});

// Spec: MUS-SPEC-13-1300E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1300e)
test('the agent view and its controls follow the roles: readers see state, owners set the rules, writers wake it, nobody outside sees it, a worker credential cannot', async t => {
  if (skip(t)) return;
  const f = await fleet(t);
  const { w } = f;
  await f.configure({ schedule: { everySeconds: 7200, title: 'Hourly sweep' }, quiet: await f.window(false), dailyCostCapUsd: 5, dailyWakeCap: 20, connectorIds: ['c-1'] });
  const v = await f.status(f.sessions.vic);
  assert.deepEqual(Object.keys(v).sort(), ['accountId', 'connectorIds', 'cost', 'doingNow', 'heldWakes', 'lastSeen', 'lastWake', 'name', 'nextWake', 'projectId', 'quiet', 'schedule', 'state', 'workerId']);
  assert.deepEqual([v.name, v.state, v.schedule, v.cost.dailyCapMicro, v.cost.dailyWakeCap], ['Ops box', 'sleeping', { everySeconds: 7200, title: 'Hourly sweep' }, 5_000_000, 20]);
  assert.doesNotMatch(JSON.stringify(v), /agensh/i, 'no engine name in what the page is given');

  await assert.rejects(() => f.status(f.sessions.dan), (e: any) => e.status === 403, 'a person with no access to the project cannot see its agents');
  for (const [who, name] of [[f.sessions.ana, 'a writer'], [f.sessions.vic, 'a viewer'], [f.sessions.dan, 'a stranger']] as const)
    await assert.rejects(() => f.configure({ dailyCostCapUsd: 999 }, who), (e: any) => e.status === 403, `${name} cannot change its rules`);
  const owner = await f.configure({ dailyCostCapUsd: 7, schedule: { everySeconds: 7200, title: 'Hourly sweep' }, connectorIds: ['c-1'] }, f.sessions.ola);
  assert.equal(owner.agents[0]!.cost.dailyCapMicro, 7_000_000, 'the project owner can');
  await assert.rejects(() => ask(f, 'From a viewer', f.sessions.vic), (e: any) => e.status === 403, 'a viewer cannot wake it');
  assert.equal((await ask(f, 'From a writer')).status, 'ticket');
  const same = randomUUID();
  const a = await w.call('server.agents.wake', { projectId: f.p, workerId: f.made.worker.id, requestId: same, title: 'Once', text: '' }, f.sessions.ana) as { duplicate: boolean };
  const b = await w.call('server.agents.wake', { projectId: f.p, workerId: f.made.worker.id, requestId: same, title: 'Once', text: '' }, f.sessions.ana) as { duplicate: boolean };
  assert.deepEqual([a.duplicate, b.duplicate], [false, true], 'a retried request is answered, not repeated');
  await assert.rejects(() => w.call('server.agents.wake', { projectId: f.p, workerId: randomUUID(), requestId: randomUUID(), title: 'x', text: '' }, f.sessions.ana), (e: any) => e.status === 404, 'an unknown computer');

  // A computer can use the claim path and nothing here: the gateway refuses every other command by name.
  for (const command of ['server.agents.status', 'server.agents.configure', 'server.agents.wake']) {
    const r = await w.worker(f.made.token, command, { projectId: f.p, workerId: f.made.worker.id });
    assert.equal(r.status, 403, `${command} is not a worker command`);
  }
  const audited = (await w.store.iterateAudit()).map(e => e.action);
  for (const action of ['agent.always-on.configured', 'agent.wake.ticket', 'agent.wake.duplicate']) assert.ok(audited.includes(action), `${action} is in the audit trail`);

  // Stopping it keeps its history but nothing wakes it any more.
  await w.call('server.agents.stop', { projectId: f.p, workerId: f.made.worker.id }, f.sessions.ola);
  const stopped = await f.status();
  assert.deepEqual([stopped.schedule, stopped.nextWake, stopped.connectorIds], [null, null, []]);
  assert.ok(stopped.lastWake, 'the wake history stays');
  void (null as unknown as Workspace);
});

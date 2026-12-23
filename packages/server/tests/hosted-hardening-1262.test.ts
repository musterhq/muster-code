import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { skip, workspace, type Workspace } from './worker-harness.ts';

// Hosted tickets on PostgreSQL: per-person cap under concurrency, a bounded board, paged lists. A real temporary cluster and the real claim path.
const uuid = () => randomUUID();
const orgOf = async (w: Workspace) => (await w.db.query('SELECT id FROM hosted_task_org')).rows[0].id as string;
/** Bulk-creates tickets straight into the history table (the trigger keeps the claim index exactly as for real writes). */
const seed = async (w: Workspace, projectId: string, count: number, owner: string, creator: string, over: { priority?: number; deps?: string[]; titlePrefix?: string } = {}) => {
  const org = await orgOf(w);
  const base = (await w.db.query('SELECT count(*)::int AS n FROM hosted_task_history WHERE project_id=$1 AND revision=0', [projectId])).rows[0].n;
  await w.db.query(`WITH t AS (SELECT gen_random_uuid() AS id, g AS n FROM generate_series(1,$4::int) g)
    INSERT INTO hosted_task_history(org_id,project_id,task_id,revision,actor,request_id,operation,payload,record)
    SELECT $1,$2,id,0,$6,gen_random_uuid()::text,'project.tasks.add','{}'::jsonb, jsonb_build_object('id',id,'projectId',$2::text,'seq',n+$7::int,'title',$8::text||' '||n,'acceptance','',
      'state','todo','status','todo','revision',0,'createdAt',now(),'updatedAt',now(),'priority',$9::int,'owner',jsonb_build_object('kind','user','id',$3::text),
      'dependencies',$5::jsonb,'evidence','[]'::jsonb,'artifacts','[]'::jsonb,'attempts','[]'::jsonb,'verification',null,'permissionMode',null,'budgetMinutes',null,
      'blockedBy',null,'parentId',null,'ready',true,'verificationStale',false,'waitingChatId',null) FROM t`,
    [org, projectId, owner, count, JSON.stringify(over.deps ?? []), creator, base, over.titlePrefix ?? 'Seeded', over.priority ?? 2]);
};
const liveLeases = async (w: Workspace, creator: string) => (await w.db.query(`SELECT count(*)::int AS n FROM hosted_task_leases a JOIN hosted_task_latest l
  ON l.org_id=a.org_id AND l.project_id=a.project_id AND l.task_id=a.task_id WHERE l.creator=$1 AND NOT a.completed AND a.expires_at>clock_timestamp()`, [creator])).rows[0].n as number;

// Spec: MUS-SPEC-13-1262A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1262a)
test('concurrent worker claims never exceed one person\'s active-ticket cap', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const claims = { total: 0 };
  for (let round = 0; round < 4; round++) {
    const workers: string[] = [];
    for (let i = 0; i < 8; i++) {
      const projectId = await w.project(`Cap ${round}-${i}`);
      const { token, worker } = await w.createWorker(`cap-${round}-${i}`, [projectId], { maxActive: 1 });
      await w.add(projectId, w.adminSession, `Ticket ${round}-${i}`, { id: worker.serviceUserId });
      workers.push(token);
    }
    const before = await liveLeases(w, w.admin.id);
    const answers = await Promise.all(workers.map(token => w.worker(token, 'worker.claimNext', { requestId: uuid() })));
    const claimed = answers.filter(a => a.body.value?.phase === 'claimed').length;
    const live = await liveLeases(w, w.admin.id);
    assert.ok(live <= 3, `round ${round}: ${live} live leases for one person, the cap is 3 (claimed ${claimed})`);
    assert.equal(claimed, 3 - before, `round ${round}: the free slots are all used, none exceeded`);
    claims.total += claimed;
    // Free the slots for the next round: a finished lease holds nothing.
    await w.db.query('UPDATE hosted_task_leases SET completed=true');
  }
  assert.equal(claims.total, 12);
});

// Spec: MUS-SPEC-13-1262B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1262b)
test('a person at their cap waits without blocking another person\'s ticket', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const lead = await w.person('lead', 'member');
  const projects: string[] = [];
  const tokens: string[] = [];
  for (let i = 0; i < 5; i++) {
    const projectId = await w.project(`Two people ${i}`);
    await w.grant(projectId, lead, 'editor');
    const { token, worker } = await w.createWorker(`two-${i}`, [projectId], { maxActive: 1 });
    projects.push(projectId); tokens.push(token);
    // The first four tickets are the administrator's; the fifth is the lead's.
    await w.add(projectId, i < 4 ? w.adminSession : await w.session('lead'), `Ticket ${i}`, { id: worker.serviceUserId });
  }
  const answers = [];
  for (const token of tokens) answers.push((await w.worker(token, 'worker.claimNext', { requestId: uuid() })).body.value);
  assert.deepEqual(answers.slice(0, 3).map(a => a.phase), ['claimed', 'claimed', 'claimed'], 'the administrator reaches their cap of three');
  assert.notEqual(answers[3].phase, 'claimed', 'the administrator\'s fourth ticket waits');
  assert.equal(answers[4].phase, 'claimed', 'the lead\'s ticket is not blocked by the administrator\'s cap');
});

const seeded = async (t: Parameters<typeof workspace>[0]) => {
  const w = await workspace(t);
  const projectId = await w.project('Big board');
  const { token, worker } = await w.createWorker('big-runner', [projectId], { maxActive: 2 });
  return { w, projectId, token, owner: worker.serviceUserId };
};
type Page = { items: Array<{ id: string; seq: number; ready: boolean; title: string; dependencies: string[]; state: string }>; truncated: boolean; next?: number };

// Spec: MUS-SPEC-13-1263A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1263a)
test('a project board refuses tickets beyond its limit', async t => {
  if (skip(t)) return;
  const { w, projectId, owner } = await seeded(t);
  await seed(w, projectId, 5000, owner, w.admin.id);
  await assert.rejects(w.add(projectId, w.adminSession, 'One too many', { id: owner }), (e: { status?: number; message?: string }) => e.status === 409 && /board is full/i.test(String(e.message)));
  assert.equal((await w.db.query('SELECT count(*)::int AS n FROM hosted_task_latest WHERE project_id=$1', [projectId])).rows[0].n, 5000, 'nothing was written');
});

// Spec: MUS-SPEC-13-1263B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1263b)
test('the ticket list is paged by a cursor and readiness is right across pages', async t => {
  if (skip(t)) return;
  const { w, projectId, owner } = await seeded(t);
  const first = await w.add(projectId, w.adminSession, 'Gate', { id: owner });      // seq 1, stays todo: not verified
  await seed(w, projectId, 1199, owner, w.admin.id);                                  // seq 2..1200
  const dependent = await w.add(projectId, w.adminSession, 'Beyond the first page', { id: owner }, [first.id]);
  const list = (input: object = {}) => w.call('project.tasks.list', { projectId, ...input }, w.adminSession) as Promise<Page>;
  const one = await list();
  assert.equal(one.items.length, 1000);
  assert.equal(one.truncated, true);
  assert.equal(one.items[0]!.seq, 1);
  assert.equal(one.next, one.items[999]!.seq, 'the cursor is the last ticket number received');
  const two = await list({ after: one.next });
  assert.equal(two.items.length, 201);
  assert.equal(two.truncated, false);
  assert.equal(two.next, undefined, 'the last page has no cursor');
  const ids = new Set([...one.items, ...two.items].map(x => x.id));
  assert.equal(ids.size, 1201, 'no overlap and nothing missing');
  const late = two.items.find(x => x.id === dependent.id)!;
  assert.equal(late.ready, false, 'a ticket whose dependency is on another page and not verified is not ready');
  assert.equal(one.items.find(x => x.id === first.id)!.ready, true);
  const small = await list({ limit: 5 });
  assert.equal(small.items.length, 5);
  assert.equal(small.next, small.items[4]!.seq);
  await assert.rejects(list({ limit: 1001 }), (e: { status?: number }) => e.status === 400);
  await assert.rejects(list({ limit: 0 }), (e: { status?: number }) => e.status === 400);
  await assert.rejects(list({ after: 'x' }), (e: { status?: number }) => e.status === 400);
});

// Spec: MUS-SPEC-13-1263C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1263c)
test('an urgent ticket beyond the first page is claimed first', async t => {
  if (skip(t)) return;
  const { w, projectId, token, owner } = await seeded(t);
  await seed(w, projectId, 1200, owner, w.admin.id);
  const urgent = await w.add(projectId, w.adminSession, 'Urgent', { id: owner }, [], { priority: 0 });
  const started = Date.now();
  const claim = (await w.worker(token, 'worker.claimNext', { requestId: uuid() })).body.value;
  assert.equal(claim.phase, 'claimed');
  assert.equal(claim.task.id, urgent.id);
  assert.ok(Date.now() - started < 2000, 'the claim is an index lookup, not a scan of the board');
});

// Spec: MUS-SPEC-13-1264A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1264a)
test('the worker list is paged and stays admin only', async t => {
  if (skip(t)) return;
  const w = await workspace(t);
  const projectId = await w.project('Workers');
  for (let i = 0; i < 5; i++) await w.createWorker(`page-${i}`, [projectId]);
  type Row = { id: string; name: string };
  const list = (input: object, who = w.adminSession) => w.call('server.workers.list', input, who) as Promise<Row[]>;
  const all = await list({});
  assert.equal(all.length, 5);
  const seen: string[] = [];
  let after: string | undefined;
  for (let guard = 0; guard < 5; guard++) {
    const page = await list({ limit: 2, ...(after ? { after } : {}) });
    if (!page.length) break;
    assert.ok(page.length <= 2);
    seen.push(...page.map(r => r.id));
    after = page[page.length - 1]!.id;
  }
  assert.deepEqual(seen, all.map(r => r.id), 'pages join up in creation order with no overlap');
  await assert.rejects(list({ limit: 501 }), (e: { status?: number }) => e.status === 400);
  await assert.rejects(list({ after: 'nope' }), (e: { status?: number }) => e.status === 400);
  const member = await w.person('mem', 'member');
  void member;
  await assert.rejects(list({}, await w.session('mem')), (e: { status?: number }) => e.status === 403);
});

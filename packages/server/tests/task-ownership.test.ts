import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { test, type TestContext } from 'node:test';
import { MusterServer } from '../src/server.ts';
import { defaultConfig } from '../src/config.ts';
import { Client } from 'pg';
import { Accounts } from '../src/auth/accounts.ts';
import { AuditLog } from '../src/audit.ts';
import { dispatch, type RpcContext } from '../src/rpc.ts';
import { openServerStore } from '../src/store/sqlite.ts';
import type { ProjectTaskView } from '../../agent-app/src/shared/domains/projects-protocol.ts';

function cluster(t: TestContext) {
  const dir = mkdtempSync('/tmp/muster-tasks-');
  const run = (cmd: string, ...args: string[]) => execFileSync(cmd, ['-D', join(dir, 'data'), ...args],
    { env: { PATH: process.env.PATH, LC_ALL: 'C', HOME: dir } });
  run('initdb', '-A', 'trust', '-U', 'fixture', '-E', 'UTF8', '--no-sync');
  run('pg_ctl', '-l', join(dir, 'log'), '-o', `-h '' -k ${dir}`, '-w', 'start');
  t.after(() => {
    run('pg_ctl', '-m', 'fast', '-w', 'stop');
    rmSync(dir, { recursive: true, force: true });
  });
  const url = `postgresql://fixture@localhost/postgres?host=${encodeURIComponent(dir)}`;
  return {url,dir,run};
}

// Spec: MUS-SPEC-13-1087A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1087a)
test('PostgreSQL owns authenticated project task revisions', async t => {
  if (spawnSync('initdb', ['--version']).error || process.getuid?.() === 0) return t.skip('requires non-root PostgreSQL');
  const {url,dir,run} = cluster(t);
  let store = await openServerStore(url);
  const db = new Client({ connectionString: url });
  await db.connect();
  try {
    const projects = [{ id: 'legacy', folderIds: [] as string[] }];
    const snapshot = () => ({ projects, folders: [], chats: [], version: 1 });
    let onPublished: ((id:string) => Promise<void>) | undefined;
    const runtime = { running: true, cachedSnapshot: snapshot, snapshot,
      async createReservedProject(id: string) {
        const project = { id, folderIds: [] };
        projects.push(project);
        await onPublished?.(id);
        return project;
      },
      async invoke(name: string, input: {projectId: string}) {
      if (name === 'project.create') {
        const project = { id: randomUUID(), folderIds: [] };
        projects.push(project);
        return project;
      }
      if (name === 'project.members.add') return { id: randomUUID() };
      if (name === 'project.work') return { tasks: {items: [], truncated: false}, activity: {items: [], truncated: false} };
      if (name === 'project.export') return { schemaVersion: 2, tasks: {items: [], truncated: false}, activity: {items: [], truncated: false} };
      if (input.projectId === 'legacy' && name === 'project.tasks.list') return { items: ['existing'], truncated: false };
      throw Error(`unexpected runtime fallback: ${name}`);
    }};
    const accounts = () => new Accounts(store, new AuditLog(store));
    const password = randomUUID();
    const owner = await accounts().initOwner({ username: 'fixture', password });
    const editor = { ...owner, id: randomUUID(), username: 'editor', role: 'member' as const };
    await store.createUser(editor);
    const signIn = async (username: string) => (await accounts().login(username, password)).sessionToken;
    const admin = await signIn(owner.username), member = await signIn(editor.username);
    const call = async (command: string, input: object, token = admin) => {
      const principal = await accounts().authenticateSession(token);
      assert.ok(principal);
      return dispatch({ store, runtime, audit: new AuditLog(store), bumpAccess() {} } as unknown as RpcContext, principal, command, input);
    };
    const create = async () => (await call('project.create', { name: 'Fixture', goal:'', folderIds:[], taskStorage: 'postgres' }) as {id:string}).id;
    const projectId = await create(), other = await create();
    await db.query(enrollmentFailure);
    let concurrent: PromiseSettledResult<unknown>[] = [];
    onPublished = async id => {
      concurrent = await Promise.allSettled([
        call('project.tasks.list',{projectId:id}),
        call('project.tasks.add',{projectId:id,title:'Race',dependencies:[],requestId:'race'}),
      ]);
    };
    await assert.rejects(create(), /awaiting enrollment/i);
    assert.equal(concurrent.length,2);
    for (const result of concurrent) {
      assert.equal(result.status,'rejected');
      assert.equal(result.reason.code,'task-storage-pending');
    }
    const failed = projects.at(-1)!.id;
    await assert.rejects(call('project.tasks.add', {projectId:failed,title:'blocked',dependencies:[],requestId:'blocked'}), /enrollment/i);
    await db.query('DROP TRIGGER interrupt_enrollment ON hosted_task_projects');
    await Promise.all([store.hostedTasks!.reconcile([failed]),store.hostedTasks!.reconcile([failed])]);
    assert.deepEqual(await call('project.tasks.list',{projectId:failed}),{items:[],truncated:false});
    assert.equal((await store.projectAccessFor(owner.id)).filter(a=>a.projectId===failed).length,1);
    const grant = (role: 'editor'|'viewer') => store.setProjectAccess({ projectId, role, userId: editor.id, memberId: null, grantedBy: owner.id, createdAt: new Date().toISOString() });
    await grant('editor');
    const add = { projectId, title: 'Deliver', dependencies: [], acceptance: 'Tests', requestId: 'add' };
    const task = await call('project.tasks.add', add, member) as ProjectTaskView;
    assert.deepEqual(task.owner, {kind:'user',id:owner.id}, 'nobody named: the project lead gets it (13-1410A)');
    assert.deepEqual(await call('project.tasks.add', add, member), task);
    await assert.rejects(call('project.tasks.add', {...add, title: 'Changed'}, member), /request/i);
    const key = { projectId, id: task.id };
    const edit = (id: string) => call('project.tasks.edit', { ...key, revision: task.revision, requestId: id, patch: { owner: {kind:'user', id} } });
    const race = await Promise.allSettled([edit(owner.id), edit(editor.id)]);
    assert.equal(race.filter(x => x.status === 'fulfilled').length, 1);
    const winner = await call('project.tasks.get', key) as ProjectTaskView;
    assert.equal(winner.owner.id, race[0]!.status === 'fulfilled' ? owner.id : editor.id);
    assert.equal(winner.revision, task.revision + 1);
    const evidence = { ...key, revision: winner.revision, entries: ['tested'], requestId: 'proof' };
    await db.query(`CREATE FUNCTION interrupt_write() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'interrupted'; END $$;
      CREATE CONSTRAINT TRIGGER interrupt AFTER INSERT ON hosted_task_history DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION interrupt_write()`);
    await assert.rejects(call('project.tasks.addEvidence', evidence));
    assert.deepEqual(await call('project.tasks.get', key), winner);
    await db.query('DROP TRIGGER interrupt ON hosted_task_history');
    const saved = await call('project.tasks.addEvidence', evidence) as ProjectTaskView;
    assert.deepEqual(saved.evidence, ['tested']);
    // Simulate a writer disappearing while holding the project lock before commit.
    await db.query('BEGIN');
    await db.query('SELECT 1 FROM hosted_task_projects WHERE project_id=$1 FOR UPDATE',[projectId]);
    await db.query(`INSERT INTO hosted_task_history(org_id,project_id,task_id,revision,actor,request_id,operation,payload,record)
      SELECT org_id,project_id,task_id,revision+1,actor,'abandoned',operation,payload,$2 FROM hosted_task_history
      WHERE project_id=$1 ORDER BY revision DESC LIMIT 1`, [projectId,{...saved,revision:saved.revision+1,evidence:['uncommitted']}]);
    await db.end();
    assert.deepEqual(await call('project.tasks.get', key), saved);
    await store.close();
    run('pg_ctl','-l',join(dir,'log'),'-m','fast','-w','restart');
    store = await openServerStore(url);
    assert.deepEqual(await call('project.tasks.addEvidence', evidence), saved);
    assert.deepEqual(await call('project.tasks.list', {projectId}), { items:[saved], truncated:false });
    const work = await call('project.work', {projectId}) as {tasks:{items:unknown[]}; activity:{items:{actor:string}[]}};
    assert.deepEqual(work.tasks.items, [saved]);
    // A request id sent again is now one visible "Duplicate request ignored" line (13-1400E); the three real changes are what this checks.
    const changes = (work.activity.items as {actor:string; summary:string}[]).filter(a => !a.summary.startsWith('Duplicate request ignored'));
    assert.equal(changes.length, 3);
    assert.equal(changes[2]!.actor, `user:${editor.id}`);
    await assert.rejects(call('project.tasks.get', {...key, projectId: other}), /not found/i);
    await assert.rejects(call('project.tasks.get', {...key, projectId: other}, member), /access/i);
    await assert.rejects(call('project.tasks.dispatch', key), /unsupported/i);
    // Export is served from PostgreSQL for a hosted project (13-1241E); it was a 409 before.
    assert.equal(((await call('project.export', {projectId})) as {tasks:{items:unknown[]}}).tasks.items.length, 1);
    await assert.rejects(call('project.tasks.add', {...add,requestId:'fake',orgId:'fake'}), /unsupported/i);
    await assert.rejects(call('project.tasks.add', {...add,projectId:other,owner:{kind:'user',id:editor.id}}), /access/i);
    await grant('viewer');
    assert.deepEqual(await call('project.tasks.get', key, member),saved);
    await assert.rejects(call('project.tasks.add', add, member), /access/i);
    await store.removeProjectAccess(projectId, editor.id);
    await assert.rejects(call('project.tasks.get', key, member), /access/i);
    assert.deepEqual(await call('project.tasks.list', {projectId:'legacy'}), {items:['existing'], truncated:false});
  } finally {
    await db.end().catch(() => undefined);
    await store.close();
  }
});

const enrollmentFailure = `CREATE FUNCTION fail_enrollment() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN RAISE EXCEPTION 'interrupted enrollment'; END $$;
  CREATE TRIGGER interrupt_enrollment BEFORE INSERT ON hosted_task_projects FOR EACH ROW EXECUTE FUNCTION fail_enrollment()`;

// Spec: MUS-SPEC-13-1087C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1087c)
test('Hosted dispatch fences workers and requires independent review', async t => {
  if (spawnSync('initdb', ['--version']).error || process.getuid?.() === 0) return t.skip('requires non-root PostgreSQL');
  const {url} = cluster(t);
  let store = await openServerStore(url);
  const db = new Client({connectionString:url});
  await db.connect();
  try {
    const projects: {id:string;folderIds:string[]}[] = [];
    const snapshot = () => ({projects,folders:[],chats:[],version:1});
    const runtime = {running:true,snapshot,cachedSnapshot:snapshot,
      async createReservedProject(id:string) { projects.push({id,folderIds:[]}); return {id}; },
      async invoke(name:string) {
        if (name==='project.members.add') return {id:randomUUID()};
        if (name==='project.work') return {tasks:{items:[]},activity:{items:[]}};
        throw Error(`runtime fallback: ${name}`);
      }};
    const accounts = () => new Accounts(store,new AuditLog(store));
    const password = randomUUID();
    const owner = await accounts().initOwner({username:'reviewer',password});
    const invite = await accounts().createInvite(owner,{role:'member'});
    const worker = await accounts().acceptInvite(invite.token,{username:'worker',password});
    const login = async (name:string) => (await accounts().authenticateSession((await accounts().login(name,password)).sessionToken))!;
    const admin = await login('reviewer'), a = await login('worker'), b = await login('worker');
    const call = (command:string,input:object,principal=admin) =>
      dispatch({store,runtime,audit:new AuditLog(store),bumpAccess(){}} as unknown as RpcContext,principal,command,input);
    const create = async () => (await call('project.create',{name:'Fleet',taskStorage:'postgres',goal:'',folderIds:[]}) as {id:string}).id;
    const projectId = await create(), other = await create();
    const grant = (role:'editor'|'viewer') => store.setProjectAccess({projectId,userId:worker.id,role,memberId:null,createdAt:'',grantedBy:owner.id});
    await grant('editor');
    const add = (dependencies:string[]=[]) => call('project.tasks.add',{projectId,title:'Work',requestId:randomUUID(),dependencies,owner:{kind:'user',id:worker.id}}) as Promise<ProjectTaskView>;
    const first = await add(), child = await add([first.id]);
    const key = {projectId,id:first.id,revision:first.revision};
    const claim = (task:ProjectTaskView) => ({projectId,id:task.id,revision:task.revision,action:'claim',requestId:randomUUID()});
    type Lease = {leaseId:string;phase:string;expiresAt:string};
    const send = (input:object,principal=a) => call('project.tasks.dispatch',input,principal) as Promise<Lease>;
    await assert.rejects(send(claim(child)),/depend/i);
    await assert.rejects(call('project.tasks.edit',{...key,requestId:'cycle',patch:{dependencies:[child.id]}}),/cycle/i);
    await assert.rejects(call('project.tasks.add',{projectId:other,title:'Foreign',dependencies:[first.id],requestId:'foreign'}),/depend/i);
    await assert.rejects(send(claim(first),admin),/assign/i);
    await assert.rejects(send({...claim(first),workerId:worker.id}),/unsupported/i);
    await assert.rejects(send({...claim(first),revision:9}),/revision/i);
    const reassigned = await add();
    await call('project.tasks.edit',{projectId,id:reassigned.id,revision:0,requestId:'reassign',patch:{owner:{kind:'user',id:owner.id}}});
    await assert.rejects(send(claim(reassigned)),/revision/i);
    await assert.rejects(send({...claim(reassigned),revision:1}),/assign/i);
    const race = await Promise.allSettled([send(claim(first),a),send(claim(first),b)]);
    const wins = race.filter(x=>x.status==='fulfilled');
    assert.equal(wins.length,1);
    const lease = wins[0]!.value;
    assert.equal(lease.phase,'claimed');
    const [winner,loser] = race[0]!.status==='fulfilled' ? [a,b] : [b,a];
    const ack = {...key,action:'ack',leaseId:lease.leaseId,requestId:'accept'};
    await assert.rejects(send(ack,loser!),/lease/i);
    await assert.rejects(send({...ack,projectId:other},winner!),/access/i);
    await grant('viewer');
    await assert.rejects(send(ack,winner!),/access/i);
    await grant('editor');
    assert.equal((await send(ack,winner!)).phase,'accepted');
    const renew = {...ack,action:'heartbeat',requestId:'renew'};
    assert.equal((await send(renew,winner!)).phase,'accepted');
    const stale = await login('worker');
    await store.revokeSession(stale.session!.idHash,new Date().toISOString());
    await assert.rejects(send(claim(await add()),stale),/sign in/i);
    await assert.rejects(call('project.tasks.edit',{...key,requestId:'move',patch:{owner:{kind:'user',id:owner.id}}}),/lease/i);
    const work = await call('project.work',{projectId}) as {dispatching:string[]};
    assert.deepEqual(work.dispatching,[first.id]);
    await store.close();
    store = await openServerStore(url);
    const finish = {...ack,action:'complete',requestId:'finish',entries:['passed']};
    await assert.rejects(send({...finish,entries:[]},winner!),/evidence/i);
    const done = await send(finish,winner!);
    assert.equal(done.phase,'review');
    assert.deepEqual(await send(finish,winner!),done);
    await assert.rejects(send({...finish,entries:['changed']},winner!),/request/i);
    const read = (id:string) => call('project.tasks.get',{projectId,id}) as Promise<ProjectTaskView>;
    const review = await read(first.id);
    assert.equal(review.state,'review');
    assert.deepEqual(review.evidence,['passed']);
    assert.equal((await read(child.id)).ready,false);
    const verify = {...key,revision:review.revision,requestId:'verify',kind:'manual',notes:'Checked'};
    await assert.rejects(call('project.tasks.verify',verify,winner!),/review/i);
    const token = await accounts().createToken(owner,{name:'automation'});
    await assert.rejects(call('project.tasks.verify',verify,(await accounts().authenticateToken(token.token))!),/review/i);
    await assert.rejects(call('project.tasks.verify',{...verify,notes:'Tests did not pass'}),/note does not confirm/i);
    assert.equal((await read(first.id)).state,'review');
    assert.equal((await read(child.id)).ready,false);
    await call('project.tasks.verify',verify);
    assert.equal((await read(child.id)).ready,true);
    const expired = await send(claim(child));
    await assert.rejects(send({...claim(child),action:'heartbeat',leaseId:expired.leaseId}),/accept/i);
    await db.query("UPDATE hosted_task_leases SET expires_at=clock_timestamp() WHERE task_id=$1",[child.id]);
    await assert.rejects(send(claim(child),b),/backoff/i);
    const expire = () => db.query("UPDATE hosted_task_leases SET expires_at=clock_timestamp()-interval '10 seconds' WHERE task_id=$1",[child.id]);
    await expire();
    const replacement = await send(claim(child),b);
    assert.notEqual(replacement.leaseId,expired.leaseId);
    const accept = {...claim(child),action:'ack',leaseId:replacement.leaseId};
    await assert.rejects(send({...accept,leaseId:expired.leaseId}),/lease/i);
    await send(accept,b);
    const cap = (await db.query("UPDATE hosted_task_leases SET deadline=clock_timestamp()+interval '15 seconds' WHERE task_id=$1 RETURNING deadline",[child.id])).rows[0].deadline;
    assert.equal((await send({...accept,action:'heartbeat',requestId:'cap'},b)).expiresAt,cap.toISOString());
    await send(claim(await add()));
    await assert.rejects(send(claim(await add())),/capacity/i);
    await expire();
    await assert.rejects(send({...accept,action:'heartbeat',requestId:'late'},b),/expired/i);
    // A run that went silent is no longer refused outright: it is retried after a wait (13-1267), so an immediate claim hits the backoff.
    await assert.rejects(send(claim(child)),/backoff/i);
    assert.equal((await read(child.id)).state,'needs-input');
    // The silent accepted lease holds no slot any more (13-1251A): one live claim is left, so one more fits and then the project is full.
    await send(claim(await add()));
    await assert.rejects(send(claim(await add())),/capacity/i);
  } finally { await db.end(); await store.close(); }
});

// Spec: MUS-SPEC-13-1087B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1087b)
test('PostgreSQL enrollment fails closed and reconciles after restart', async t => {
  if (spawnSync('initdb', ['--version']).error || process.getuid?.() === 0) return t.skip('requires non-root PostgreSQL');
  const {url,dir} = cluster(t);
  const password = randomUUID();
  const fixture = join(dir,'projects.json'), fallback = join(dir,'fallback');
  writeFileSync(join(dir,'index.html'),'<html></html>');
  writeFileSync(join(dir,'shim.js'),'');
  writeFileSync(join(dir,'service.cjs'),`
    const fs = require('node:fs'), file = ${JSON.stringify(fixture)};
    exports.createAgentService = () => {
      const projects = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : [];
      async function createReservedProject(id, input) {
        const project = {name:input.name,id,goal:'',folderIds:[]};
        projects.push(project); fs.writeFileSync(file,JSON.stringify(projects));
        return project;
      }
      return {createReservedProject, async invoke(name,input) {
        if (name==='app.snapshot') return {projects,folders:[],chats:[],version:1};
        if (name==='project.create') return createReservedProject(crypto.randomUUID(),input);
        if (name==='project.members.add') return {id:crypto.randomUUID()};
        if (name.startsWith('project.tasks.')) fs.writeFileSync(${JSON.stringify(fallback)},name);
        return null;
      }, async dispose() {}};
    }`);
  const port = await new Promise<number>(resolve => {
    const listener = createServer().listen(0,'127.0.0.1',()=>{
      const {port} = listener.address() as {port:number};
      listener.close(()=>resolve(port));
    });
  });
  const config = {...defaultConfig(),host:'127.0.0.1',port,database:'postgres' as const};
  const boot = () => {
    process.env.MUSTER_SERVER_DATABASE_URL = url;
    return new MusterServer({dataDir:join(dir,'server'),runtimeDir:dir,config,log:()=>{}});
  };
  process.env.MUSTER_SERVER_WEB_DIR = process.env.MUSTER_SERVER_RENDERER_DIR = dir;
  delete process.env.MUSTER_SERVER_SECRET_KEY;
  const db = new Client({connectionString:url});
  await db.connect();
  let server = boot();
  try {
    await server.open(true);
    const owner = await server.accounts.initOwner({username:'administrator',password});
    for (const username of ['alice','bob']) {
      const invite = await server.accounts.createInvite(owner,{role:'member'});
      await server.accounts.acceptInvite(invite.token,{username,password});
    }
    let origin = await server.start();
    const login = async (username:string) => {
      const res = await fetch(origin+'/api/auth/login',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({username,password})});
      assert.equal(res.status,200);
      const {csrf} = await res.json() as {csrf:string};
      const cookie = res.headers.get('set-cookie')!.split(';')[0]!;
      return (command:string,input:object) => fetch(origin+'/rpc',{method:'POST',
        headers:{origin,'content-type':'application/json',cookie,'x-muster-csrf':csrf},body:JSON.stringify({command,input})});
    };
    const alice = await login('alice'), bob = await login('bob'), admin = await login('administrator');
    const unrelated = await bob('project.create',{name:'Other',folderIds:[],goal:''});
    assert.equal(unrelated.status,200);
    await db.query(enrollmentFailure);
    const failed = await alice('project.create',{name:'Private',folderIds:[],goal:'',taskStorage:'postgres',id:'forged'});
    const projectId = (await server.runtime!.snapshot(true)).projects.find(p=>p.name==='Private')!.id;
    assert.notEqual(projectId,'forged');
    const input = {projectId,title:'Only once',dependencies:[],requestId:'once'};
    const blocked = await Promise.all([admin('project.tasks.add',input),admin('project.tasks.list',{projectId})]);
    assert.equal(existsSync(fallback),false);
    assert.equal(failed.status,503);
    assert.deepEqual(blocked.map(r=>r.status),[503,503]);
    await server.stop();
    server = boot();
    origin = await server.start();
    const stillPending = await login('administrator');
    assert.equal((await stillPending('project.tasks.add',input)).status,503);
    await server.stop();
    await db.query('DROP TRIGGER interrupt_enrollment ON hosted_task_projects');
    server = boot();
    origin = await server.start();
    const creator = await login('alice'), stranger = await login('bob');
    assert.equal((await stranger('project.tasks.list',{projectId})).status,403);
    assert.equal((await stranger('project.tasks.add',input)).status,403);
    const retries = await Promise.all(Array.from({length:4},()=>creator('project.tasks.add',input)));
    assert.ok(retries.every(r=>r.status===200));
    assert.equal((await db.query('SELECT 1 FROM hosted_task_history WHERE project_id=$1',[projectId])).rowCount,1);
    const user = (await server.store.userByName('alice'))!;
    const task = (await retries[0]!.json() as {value:ProjectTaskView}).value;
    const key = {projectId,id:task.id,revision:task.revision};
    const claim = await creator('project.tasks.dispatch',{...key,action:'claim',requestId:'claim'});
    assert.equal(claim.status,200);
    const {leaseId} = (await claim.json() as {value:{leaseId:string}}).value;
    assert.ok(leaseId);
    const ack = {...key,leaseId,action:'ack',requestId:'accept'};
    assert.equal((await stranger('project.tasks.dispatch',ack)).status,403);
    assert.equal((await creator('project.tasks.dispatch',ack)).status,200);
    await server.store.removeProjectAccess(projectId,user.id);
    assert.equal((await creator('project.tasks.dispatch',{...ack,action:'complete',entries:['late'],requestId:'complete'})).status,403);
    await server.store.hostedTasks!.reconcile([projectId]);
    assert.equal((await creator('project.tasks.list',{projectId})).status,403);
    assert.equal(existsSync(fallback),false);
  } finally {
    await server.stop();
    await db.end();
    for (const name of ['DATABASE_URL','WEB_DIR','RENDERER_DIR']) delete process.env[`MUSTER_SERVER_${name}`];
  }
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AuditLog } from '../src/audit.ts';
import { Accounts } from '../src/auth/accounts.ts';
import { dispatch, type RpcContext } from '../src/rpc.ts';
import { SqliteServerStore } from '../src/store/sqlite.ts';
import type { UserRecord } from '../src/store/types.ts';

// Spec: MUS-SPEC-13-1079B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1079b)
test('direct calls respect team choices and current identity', async t => {
  const store = new SqliteServerStore(':memory:');
  t.after(() => store.close());
  const person = (id: string, role: UserRecord['role']): UserRecord => ({
    id, role, username:id, displayName:id, email:null, passwordHash:null, status:'active',
    authProvider:'local', createdAt:'', updatedAt:'', lastLoginAt:null,
  });
  const admin = person('a','admin'), member = person('b','member'), peer = person('c','member');
  for (const user of [admin, member, peer]) await store.createUser(user);
  await store.setProjectAccess({projectId:'p', userId:'b', role:'editor', memberId:null, grantedBy:'a', createdAt:''});
  const assistant = {id:'private', assistant:true, title:'Helper', model:'route', status:'idle', updatedAt:''};
  const snapshot = {folders:[], projects:[{id:'p', folderIds:[]}], chats:[assistant, {id:'work', projectId:'p'}]};
  await store.setChatOwner('private', 'b', '');
  const calls: string[] = [];
  const runtime = {running:true, snapshot:async () => snapshot, cachedSnapshot:() => snapshot,
    invoke:async (name:string) => { calls.push(name); return name === 'app.snapshot' ? snapshot : name === 'providers.list' ? [{id:'x', name:'X', available:true, models:[], endpoint:'https://gateway.internal', apiKeyEnv:'SECRET', identityMasked:'a***'}] : {ok:true}; }};
  const ctx = {store, runtime, audit:new AuditLog(store), bumpAccess() {}} as unknown as RpcContext;
  const call = (user:UserRecord, cmd:string, input = {}) => dispatch(ctx, {user, via:'session'}, cmd, input);
  const set = 'server.teamPolicy.set', get = 'server.teamPolicy.get';
  const on = {personalAgents:true, showModelControls:true}, off = {personalAgents:false, showModelControls:false};
  const denied = (p:Promise<unknown>) => assert.rejects(p, {status:403});
  await denied(call(member, set, {...on, userId:'a'}));
  await denied(call(admin, 'server.tokens.create', {userId:'b'}));
  for (const input of [{}, {...on, personalAgents:'false'}, {...on, canManage:true}])
    await assert.rejects(call(admin, set, input), {status:400});
  assert.deepEqual(await call(member, get), {...off, canManage:false});
  assert.deepEqual(await call(member, 'server.assistants.list'), {assistants:[]});
  await denied(call(member, 'chat.create', {assistantName:'Personal'}));
  await denied(call(member, 'chat.send', {id:'private', chatId:'work'}));
  await denied(call(member, 'chat.update', {id:'work', model:'override'}));
  await denied(call(member, 'chat.selectProvider', {id:'work', providerId:'other', model:'override'}));
  await denied(call(member, 'providers.list'));
  assert.deepEqual(await call(member, 'app.snapshot'), {...snapshot, activeChatId:undefined, chats:[snapshot.chats[1]]});
  assert.deepEqual(calls.splice(0), ['app.snapshot']);
  await denied(call(member, 'project.tasks.edit', {projectId:'p', actor:'import'}));
  assert.deepEqual(calls, []);
  await call(member, 'project.tasks.list', {projectId:'p'});
  await call(member, 'chat.send', {id:'work', text:'Review', requestId:'request'});
  assert.deepEqual(calls, ['project.tasks.list','chat.send']);
  assert.deepEqual(await call(admin, set, on), {...on, canManage:true});
  assert.deepEqual(await call(member, 'providers.list'), [{id:'x', name:'X', available:true, models:[], identityMasked:''}]);
  assert.deepEqual(await call(admin, 'server.assistants.list'), {assistants:[]});
  await denied(call(admin, 'chat.timeline', {id:'private'}));
  await call(member, 'chat.selectProvider', {id:'work', providerId:'configured', model:'chosen'});
  await denied(call(member, 'providers.accounts.list'));
  await denied(call(peer, 'chat.create', {inheritFrom:'private'}));
  await denied(call(peer, 'chat.timeline', {id:'private'}));
  assert.deepEqual(await call(peer, 'server.assistants.list'), {assistants:[]});
  assert.deepEqual(await call(member, 'server.assistants.list'), {assistants:[{
    id:'private', title:'Helper', model:'route', status:'idle', updatedAt:''}]});
  await call(admin, set, off);
  await store.updateUser('a', {role:'viewer'});
  assert.deepEqual(await call(admin, get), {...off, canManage:false});
  await denied(call(admin, set, on));
  await denied(call(admin, 'providers.save'));
  await denied(call(member, 'chat.timeline', {id:'private'}));
  assert.deepEqual((await store.listAudit(10)).filter(r => r.action === 'team.policy.changed').map(r => r.actor), ['user:a','user:a']);
});

// Spec: MUS-SPEC-13-1079C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1079c)
test('project leads can narrow but not widen grants', async t => {
  const store = new SqliteServerStore(':memory:');
  t.after(() => store.close());
  const audit = new AuditLog(store);
  const user: UserRecord = {id:'lead', username:'lead', role:'member', displayName:'Lead', email:null,
    passwordHash:null, status:'active', authProvider:'local', createdAt:'', updatedAt:'', lastLoginAt:null};
  for (const id of ['lead', 'peer']) {
    await store.createUser({...user, id, username:id});
    await store.setProjectAccess({projectId:'p', userId:id, role:id === 'lead' ? 'owner' : 'editor', memberId:null, grantedBy:'a', createdAt:''});
  }
  const runtime = {running:true, snapshot:async () => ({projects:[{id:'p', name:'Team'}]}), invoke:async () => ({id:'roster'})};
  const ctx = {store, audit, accounts:new Accounts(store, audit), runtime, bumpAccess() {}} as unknown as RpcContext;
  const call = (cmd:string, role:string) => dispatch(ctx, {user, via:'session'}, cmd, {projectId:'p', userId:'peer', role});
  await call('server.access.set','viewer');
  await assert.rejects(call('server.access.set','editor'), {status:403});
  await assert.rejects(call('server.invites.create','member'), {status:403});
  await assert.rejects(call('server.agents.invite','member'), {status:403});
  await assert.rejects(call('project.members.update','owner'), {status:403});
  await assert.rejects(call('project.agent.gov.set','owner'), {status:403});
  await store.updateUser('lead', {role:'viewer'});
  await assert.rejects(call('server.access.remove','viewer'), {status:403});
  assert.equal((await store.projectAccessFor('peer'))[0]?.role, 'viewer');
});

// Spec: MUS-SPEC-13-1079E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1079e)
test('ordinary members never receive hidden settings, provider details or server paths', async t => {
  const store = new SqliteServerStore(':memory:');
  t.after(() => store.close());
  const person = (id: string, role: UserRecord['role']): UserRecord => ({ id, role, username: id, displayName: id, email: null, passwordHash: null, status: 'active', authProvider: 'local', createdAt: '', updatedAt: '', lastLoginAt: null });
  const [admin, member] = [person('a', 'admin'), person('m', 'member')];
  for (const u of [admin, member]) await store.createUser(u);
  await store.setMeta('team.policy', JSON.stringify({ personalAgents: false, showModelControls: false }));
  const entry = { id: 'x', name: 'X', path: '/srv/muster/plugins/x', readme: 'secret notes', readError: 'EACCES /srv', skills: [] };
  const answers: Record<string, unknown> = {
    'settings.get': { values: { 'appearance.theme': 'dark', 'general.defaultModel': { providerId: 'gateway', model: 'm' } } },
    'plugins.list': [entry], 'plugins.inventory': [entry], 'extensions.inventory': { skills: [entry], plugins: [entry] },
  };
  const snapshot = { folders: [], projects: [], chats: [] };
  const runtime = { running: true, snapshot: async () => snapshot, cachedSnapshot: () => snapshot, invoke: async (c: string) => answers[c] ?? [] };
  const ctx = { store, runtime, audit: new AuditLog(store), bumpAccess() {} } as unknown as RpcContext;
  const call = (u: UserRecord, cmd: string, input = {}) => dispatch(ctx, { user: u, via: 'session' }, cmd, input) as Promise<any>;
  assert.equal((await call(member, 'settings.get')).values['general.defaultModel'], null);
  assert.equal((await call(member, 'settings.get')).values['appearance.theme'], 'dark');
  assert.equal((await call(admin, 'settings.get')).values['general.defaultModel'].model, 'm');
  for (const cmd of ['plugins.list', 'plugins.inventory', 'extensions.inventory']) {
    for (const principal of [member, admin]) await assert.rejects(call(principal, cmd), { status: 501, code: 'desktop-only' });
  }
  // Also verify defense in depth if an inventory comes from a different runtime path.
  const { filterOutput, accessView: buildView } = await import('../src/access.ts');
  const filtered = (cmd: string) => filterOutput(buildView(member, [], new Map()), cmd, answers[cmd], snapshot as never) as any;
  for (const cmd of ['plugins.list', 'plugins.inventory']) assert.deepEqual(filtered(cmd)[0], { id:'x', name:'X', skills:[], path:'', readme:null, readError:null });
  const inv = filtered('extensions.inventory');
  assert.equal(JSON.stringify(inv).includes('/srv'), false);
  assert.equal(JSON.stringify(inv).includes('secret notes'), false);
  for (const cmd of ['mcp.servers.list', 'mcp.servers.logs', 'mcp.servers.tools', 'ssh.hosts.list', 'providers.secret.status', 'providers.cli.status', 'setup.status', 'extensions.installed', 'extensions.sources.list', 'settings.terminalShells', 'settings.export', 'settings.diagnostics'])
    await assert.rejects(call(member, cmd, { id: 'x', providerId: 'x' }), { status: /^(mcp|extensions)\./.test(cmd) ? 501 : 403 }, cmd);
  const { filterEvent, accessView } = await import('../src/access.ts');
  const view = accessView(member, [], new Map(), { personalAgents: false, showModelControls: false });
  const event = filterEvent(view, { type: 'settingsChanged', values: { 'general.defaultModel': { providerId: 'g', model: 'm' } } } as never, snapshot as never) as any;
  assert.equal(event.values['general.defaultModel'], null);
});

// Spec: MUS-SPEC-13-1079F (docs/spec/clauses/13-muster-server.md#mus-spec-13-1079f)
test('the project list tells a lead exactly which changes are allowed', async t => {
  const store = new SqliteServerStore(':memory:');
  t.after(() => store.close());
  const person = (id: string, role: UserRecord['role']): UserRecord => ({ id, role, username: id, displayName: id, email: null, passwordHash: null, status: 'active', authProvider: 'local', createdAt: '', updatedAt: '', lastLoginAt: null });
  const everyone = [person('admin', 'admin'), person('lead', 'member'), person('peer', 'member'), person('co', 'member'), person('guest', 'viewer')];
  for (const u of everyone) await store.createUser(u);
  const give = (userId: string, role: 'owner' | 'editor' | 'viewer') => store.setProjectAccess({ projectId: 'p', userId, role, memberId: null, grantedBy: 'admin', createdAt: '' });
  await give('lead', 'owner'); await give('co', 'owner'); await give('peer', 'editor'); await give('guest', 'viewer');
  const runtime = { running: true, snapshot: async () => ({ projects: [{ id: 'p', name: 'Team' }] }), cachedSnapshot: () => ({ projects: [{ id: 'p', name: 'Team' }] }), invoke: async () => null };
  const ctx = { store, runtime, audit: new AuditLog(store), bumpAccess() {} } as unknown as RpcContext;
  const view = async (who: string) => ((await dispatch(ctx, { user: everyone.find(u => u.id === who)!, via: 'session' }, 'server.projects.mine', {})) as any[])[0];
  const lead = await view('lead');
  assert.deepEqual(lead.permissions, { invite: false, widen: false, narrow: true, removeOwners: false });
  const by = (id: string) => lead.members.find((m: any) => m.userId === id);
  assert.deepEqual([by('peer').allowedRoles, by('peer').canRemove], [['viewer'], true]);
  assert.deepEqual([by('co').allowedRoles, by('co').canRemove], [[], false], 'another owner is out of reach');
  assert.deepEqual([by('lead').allowedRoles, by('lead').canRemove], [[], false], 'not yourself');
  assert.deepEqual([by('guest').allowedRoles, by('guest').canRemove], [[], true], 'a viewer is already as narrow as it gets');
  const admin = await view('admin');
  assert.deepEqual(admin.permissions, { invite: true, widen: true, narrow: true, removeOwners: true });
  assert.deepEqual(admin.members.find((m: any) => m.userId === 'peer').allowedRoles, ['owner', 'editor', 'viewer']);
  assert.deepEqual(admin.members.find((m: any) => m.userId === 'guest').allowedRoles, ['viewer']);
  const viewer = await view('guest');
  assert.deepEqual([viewer.canManage, viewer.permissions.narrow, viewer.members.every((m: any) => !m.allowedRoles.length && !m.canRemove)], [false, false, true]);
});

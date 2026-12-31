import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {createMemoryIdentity,normalizeRemote} from '../src/runtime/memory-identity.ts';

const mac=(email:string|undefined,remotes:Record<string,string>={},env:Record<string,string>={})=>createMemoryIdentity({env,user:()=>'someone@host',git:(args,cwd)=>args.includes('user.email')?email:cwd?remotes[cwd]:undefined});

test('remote URLs normalise to host/org/repo, whatever the form, and never keep credentials', () => {
  for (const url of ['git@github.com:Musterhq/Muster-Code.git','https://github.com/musterhq/muster-code','https://alex:ghp_secret@github.com/musterhq/muster-code.git/','ssh://git@github.com/musterhq/muster-code.git'])
    assert.equal(normalizeRemote(url),'github.com/musterhq/muster-code',url);
  assert.equal(normalizeRemote(''),undefined);
  assert.equal(normalizeRemote('not a url'),undefined);
});

test('personal memory is one bank per person, never shared between colleagues', () => {
  const alex=mac('alex@acme.com'),sam=mac('sam@acme.com'),alexLaptop=mac('Alex@Acme.com');
  assert.notDeepEqual(alex.personal(),sam.personal(),'two people never share a personal bank');
  assert.deepEqual(alex.personal(),alexLaptop.personal(),'the same person on another Mac gets the same bank');
  assert.equal(alex.personal().kind,'user');
  assert.ok(!JSON.stringify(alex.personal()).includes('alex'),'only a hash reaches the server');
  assert.deepEqual(mac(undefined,{}, {MUSTER_MEMORY_IDENTITY:'alex@acme.com'}).personal(),alex.personal(),'IT can set the identity explicitly');
  assert.notDeepEqual(mac(undefined).personal(),alex.personal(),'without git email, username@host keeps it per person');
});

test('a repository folder on Team is shared by everyone working on it; a folder without a remote stays private', () => {
  const alex=mac('alex@acme.com',{'/Users/alex/code/app':'git@github.com:acme/app.git','/Users/alex/notes':''});
  const sam=mac('sam@acme.com',{'/home/sam/src/app':'https://github.com/acme/app'});
  const a=alex.folder({id:'f-1',path:'/Users/alex/code/app'},'team'),s=sam.folder({id:'f-99',path:'/home/sam/src/app'},'team');
  assert.deepEqual(a,s,'same repository, different paths and folder ids: one team bank');
  assert.notDeepEqual(alex.folder({id:'f-2',path:'/Users/alex/notes'},'team'),sam.folder({id:'f-2',path:'/Users/alex/notes'},'team'),'no remote: private to each person');
  assert.equal(alex.describe({path:'/Users/alex/code/app'},'team'),'team');
  assert.equal(alex.describe({path:'/Users/alex/code/app'},'personal'),'private');
  assert.equal(alex.describe({path:'/Users/alex/notes'},'team'),'private');
  assert.equal(alex.describe(),'personal');
  assert.equal(alex.repoBacked({path:'/Users/alex/code/app'}),true);
  assert.equal(alex.repoBacked({path:'/Users/alex/notes'}),false);
});

test('a Project on the same repository and name is shared on Team; otherwise private', () => {
  const alex=mac('alex@acme.com',{'/a/app':'git@github.com:acme/app.git'}),sam=mac('sam@acme.com',{'/b/app':'https://github.com/acme/app.git'});
  assert.deepEqual(alex.project({id:'p1',name:'Launch 0.4'},{id:'f1',path:'/a/app'},'team'),sam.project({id:'p9',name:'launch  0.4'},{id:'f9',path:'/b/app'},'team'));
  assert.notDeepEqual(alex.project({id:'p1',name:'Launch 0.4'},{id:'f1',path:'/a/app'},'team'),alex.project({id:'p2',name:'Other'},{id:'f1',path:'/a/app'},'team'));
  assert.notDeepEqual(alex.project({id:'p1',name:'Solo'}),sam.project({id:'p1',name:'Solo'}),'no repository: private per person');
});

/** The ids main b6890a70 computed, so a Team bank keeps every note already in it. */
const legacy=(value:string)=>createHash('sha256').update(value).digest('hex').slice(0,24);

// Spec: MUS-SPEC-11-1235A (docs/spec/clauses/11-memory.md#mus-spec-11-1235a)
test('the same repository gives two people different banks on Personal and one bank on Team, and Team keeps the old bank id', async () => {
  const asha=mac('asha@example.com',{'/Users/asha/app':'git@github.com:Acme/App.git','/Users/asha/notes':''});
  const ben=mac('ben@example.org',{'/home/ben/src/app':'https://github.com/acme/app'});
  const ashaLaptop=mac('Asha@Example.com',{'/work/app':'ssh://git@github.com/acme/app.git'});
  const a={id:'f-1',path:'/Users/asha/app'},b={id:'f-77',path:'/home/ben/src/app'},al={id:'f-9',path:'/work/app'};
  // Personal: salted with the person.
  assert.notDeepEqual(asha.folder(a,'personal'),ben.folder(b,'personal'),'Personal: two people never share a repository bank');
  assert.deepEqual(asha.folder(a,'personal'),ashaLaptop.folder(al,'personal'),'Personal: the same person on another computer finds their notes');
  assert.deepEqual(asha.folder(a),asha.folder(a,'personal'),'no choice means Personal');
  assert.doesNotMatch(JSON.stringify(asha.folder(a,'personal')),/asha|acme|github/i,'only a hash reaches the server');
  assert.equal(asha.folder(a,'personal').kind,'workspace');
  // Team: shared on purpose, and the id main used, so existing team banks stay readable.
  assert.deepEqual(asha.folder(a,'team'),ben.folder(b,'team'),'Team: one bank for everyone on the repository');
  assert.deepEqual(asha.folder(a,'team'),{kind:'workspace',id:'repo-5ea3e9f8f39c0fad5a852e01'});
  assert.equal(asha.folder(a,'team').id,`repo-${legacy('repo:github.com/acme/app')}`);
  assert.notEqual(asha.folder(a,'personal').id,asha.folder(a,'team').id);
  // Projects follow the same rule.
  const pa={id:'p1',name:'Launch 0.4'},pb={id:'p9',name:'launch  0.4'};
  assert.notDeepEqual(asha.project(pa,a,'personal'),ben.project(pb,b,'personal'));
  assert.deepEqual(asha.project(pa,a,'team'),ben.project(pb,b,'team'));
  assert.equal(asha.project(pa,a,'team').id,`repo-${legacy('project:github.com/acme/app:launch 0.4')}`);
  assert.deepEqual(asha.project(pa,a),asha.project(pa,a,'personal'));
  // Ids that never were shared keep their old values.
  const ashaPerson=legacy('person:asha@example.com');
  assert.deepEqual(asha.personal(),{kind:'user',id:ashaPerson});
  assert.deepEqual(asha.folder({id:'f-2',path:'/Users/asha/notes'},'personal'),{kind:'workspace',id:`private-${legacy(`${ashaPerson}:f-2`)}`});
  assert.deepEqual(asha.folder({id:'f-2',path:'/Users/asha/notes'},'team'),asha.folder({id:'f-2',path:'/Users/asha/notes'},'personal'),'no remote: the choice does not apply');
  // The async twins agree with the sync paths.
  assert.deepEqual(await asha.folderAsync(a,'personal'),asha.folder(a,'personal'));
  assert.deepEqual(await asha.folderAsync(a,'team'),asha.folder(a,'team'));
  assert.deepEqual(await asha.projectAsync(pa,a,'team'),asha.project(pa,a,'team'));
});

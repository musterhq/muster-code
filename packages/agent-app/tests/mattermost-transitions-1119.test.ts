import assert from 'node:assert/strict';import {test} from 'node:test';import {readFileSync} from 'node:fs';import {feedKey,postTime,scopedSend} from '../src/enterprise/mattermost-view.ts';
// Spec: MUS-SPEC-13-1119C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1119c)
test('Mattermost transitions never render stale rows and tolerate missing timestamps',()=>{
 for(const bad of [undefined,null,'','x',NaN,Infinity,'1e400'])assert.equal(postTime(bad),undefined);
 assert.equal(postTime('1700000000000')?.toISOString(),'2023-11-14T22:13:20.000Z');
 const keys=[feedKey('w',true,'',''),feedKey('w',true,'c',''),feedKey('w',true,'c','r'),feedKey('w',false,'',''),feedKey('v',true,'','')];assert.equal(new Set(keys).size,keys.length);
 {const src=readFileSync(new URL('../src/enterprise/Mattermost.tsx',import.meta.url),'utf8');
  assert.doesNotMatch(src,/new Date\(Number\(item\.creation\)\)/);assert.match(src,/feed\.key === key/);assert.match(src,/account\.?\w* !== workspace/);
  assert.equal((src.match(/go\(\(\) =>/g)||[]).length,4);assert.doesNotMatch(src,/useEffect\(\(\) => \{\n\s+let live = true, pending = false;\n\s+setRows/);}
});
// Spec: MUS-SPEC-13-1119E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1119e)
test('Mattermost sends and managed panels never carry state into another workspace or account',async()=>{
 const sending:{current:string|undefined}={current:undefined};const current={current:'a'};const seen:string[]=[];
 const later=()=>{let settle!:(ok:boolean)=>void;const done=new Promise<void>((ok,no)=>{settle=(pass)=>pass?ok():no(new Error('late'));});return {done,settle};};
 const hooks=(tag:string)=>({sent:()=>seen.push(tag+':sent'),failed:()=>seen.push(tag+':failed'),settled:()=>seen.push(tag+':settled')});
 const first=later();const one=scopedSend(sending,current,'a',()=>first.done,hooks('a'));
 assert.equal(await scopedSend(sending,current,'a',async()=>{},hooks('dup')),false);
 current.current='b';const second=later();const two=scopedSend(sending,current,'b',()=>second.done,hooks('b'));
 first.settle(true);assert.equal(await one,true);assert.deepEqual(seen,[]);
 second.settle(false);assert.equal(await two,true);assert.deepEqual(seen,['b:failed','b:settled']);assert.equal(sending.current,undefined);
 seen.length=0;const third=later();const three=scopedSend(sending,current,'b',()=>third.done,hooks('b'));current.current='c';third.settle(false);await three;
 assert.deepEqual(seen,[]);assert.equal(sending.current,undefined);
 assert.equal(await scopedSend(sending,current,'c',async()=>{},hooks('c')),true);assert.deepEqual(seen,['c:sent','c:settled']);
 const desk=readFileSync(new URL('../src/enterprise/Mattermost.tsx',import.meta.url),'utf8');assert.match(desk,/from '\.\/mattermost-view'/);assert.match(desk,/await scopedSend\(sending, current, account,/);assert.match(desk,/current\.current = account;/);
 const entry=readFileSync(new URL('../src/enterprise/entry.tsx',import.meta.url),'utf8');
 assert.match(entry,/<ProjectBoard key=\{`\$\{account\.user\}:\$\{space\.id\}`\}/);assert.match(entry,/<Memory\s+key=\{`\$\{account\.user\}:\$\{space\.id\}`\}/);
 assert.match(entry,/<Inbox\s+key=\{JSON\.stringify\(\[account\.user, space\.id, account\.version\]\)\}/);
});

// Spec: MUS-SPEC-13-1119H (docs/spec/clauses/13-muster-server.md#mus-spec-13-1119h)
test('Mattermost desktop keys one explicit send per draft, labels unread and pages before the oldest post',async()=>{
 const view=await import('../src/enterprise/mattermost-view.ts');
 const key={current:undefined as string|undefined};
 const first=view.draftKey(key);assert.match(first,/^[A-Za-z0-9_-]{16,64}$/);
 assert.equal(view.draftKey(key),first);
 key.current=undefined;assert.notEqual(view.draftKey(key),first);
 assert.equal(view.channelLabel({id:'c',title:'Desk',unread:3}),'#Desk · 3 unread');
 assert.equal(view.channelLabel({id:'c',title:'Desk',unread:0}),'#Desk');
 assert.equal(view.channelLabel({id:'c',title:'Desk',unread:'x'}),'#Desk');
 const page=Array.from({length:30},(_,n)=>({id:'p'+n}));
 assert.equal(view.olderBefore(page,false),'p29');
 assert.equal(view.olderBefore(page.slice(1),false),'');
 assert.equal(view.olderBefore(page,true),'');
 const desk=readFileSync(new URL('../src/enterprise/Mattermost.tsx',import.meta.url),'utf8');
 assert.match(desk,/nonce: draftKey\(nonce\)/);assert.match(desk,/before: /);
});

// Spec: MUS-SPEC-13-1119G (docs/spec/clauses/13-muster-server.md#mus-spec-13-1119g)
test('simulated provider failures refuse without retry',async()=>{
 const {execFileSync}=await import('node:child_process');const {fileURLToPath}=await import('node:url');
 execFileSync(process.platform==='win32'?'python':'python3',['-B',fileURLToPath(new URL('../../../integrations/frappe/muster_enterprise/tests/mattermost.py',import.meta.url)),'Mattermost.test_simulated_provider_failures_refuse_without_retry'],{cwd:fileURLToPath(new URL('../../../integrations/frappe/muster_enterprise/tests/',import.meta.url))});
});

// Spec: MUS-SPEC-13-1119I (docs/spec/clauses/13-muster-server.md#mus-spec-13-1119i)
test('gateway pages unread posts and forwards one keyed send',async()=>{
 const {execFileSync}=await import('node:child_process');const {fileURLToPath}=await import('node:url');
 execFileSync(process.platform==='win32'?'python':'python3',['-B',fileURLToPath(new URL('../../../integrations/frappe/muster_enterprise/tests/mattermost.py',import.meta.url)),'Mattermost.test_unread_pagination_and_single_keyed_send'],{cwd:fileURLToPath(new URL('../../../integrations/frappe/muster_enterprise/tests/',import.meta.url))});
});

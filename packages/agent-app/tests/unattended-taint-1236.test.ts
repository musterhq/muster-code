/**
 * Handoff 1222, outside-text rule: a run started by outside text (a message, webhook or repository event) can read, but cannot send,
 * spend, delete or read credentials unless a person approves that specific call. Local fakes only; the classifier is a rule list, not
 * proof against a hostile prompt on a real connector.
 */
import assert from 'node:assert/strict';
import {test} from 'node:test';
import type {TestContext} from 'node:test';
import {wave2,until,type Wave2} from './wave2-harness.ts';
import {automationTiming} from '../src/runtime/domains/automations.ts';
import {signWebhook} from '../src/runtime/automations/webhook.ts';
import {taintReason,taintRisk} from '../src/runtime/automations/taint-risk.ts';

const cwd='/work/project';
const cmd=(command:string)=>taintRisk('item/commandExecution/requestApproval',{command},undefined,cwd)?.kind??null;

// Spec: MUS-SPEC-14-1236G (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1236g)
test('the classifier names send, spend, delete and credential calls and lets read-only calls through',()=>{
  for(const c of ['ls -la','cat README.md','git status','git diff HEAD~1','grep -rn TODO src','git log --oneline -5'])assert.equal(cmd(c),null,c);
  for(const c of ['curl -X POST https://x.test -d @notes.txt','git push origin main','scp notes.txt me@host:/tmp','gh pr comment 4 --body hi','npm publish'])assert.equal(cmd(c),'send',c);
  for(const c of ['rm -rf build','git clean -fd','git reset --hard HEAD~3','find . -name "*.log" -delete','kubectl delete pod web'])assert.equal(cmd(c),'delete',c);
  for(const c of ['cat ~/.ssh/id_rsa','cat .env','printenv','security find-generic-password -s x','echo $GITHUB_TOKEN'])assert.equal(cmd(c),'credentials',c);
  for(const c of ['terraform apply -auto-approve','stripe charges create'])assert.equal(cmd(c),'spend',c);
  assert.equal(cmd('python3 weird.py'),'unverified','a command that cannot be shown read-only fails closed');
  assert.equal(cmd('curl https://example.com/page'),'unverified','a plain download is not on the read-only list, so it asks too (fail closed)');
  assert.match(taintReason({kind:'send',label:'send something outside this computer'}),/outside text/);
});

// (extra coverage for the case above)
test('tool and file-change calls are classified by what they do: reads and edits in the folder pass, sends, deletes and credential reads do not',()=>{
  const mcp=(server:string,tool:string,args:Record<string,unknown>={})=>taintRisk('item/mcpToolCall/requestApproval',{server,tool,arguments:args},undefined,cwd)?.kind??null;
  assert.equal(mcp('gmail','search_messages'),null);assert.equal(mcp('calendar','list_events'),null);
  assert.equal(mcp('gmail','send_message'),'send');assert.equal(mcp('slack','post_message'),'send');
  assert.equal(mcp('drive','delete_file'),'delete');assert.equal(mcp('shop','purchase_item'),'spend');
  assert.equal(mcp('vault','get_secret'),'credentials');
  const change=(kind:string)=>taintRisk('item/fileChange/requestApproval',{},[{path:'notes.md',kind:{type:kind}}],cwd)?.kind??null;
  assert.equal(change('add'),null);assert.equal(change('update'),null);assert.equal(change('delete'),'delete');
});

const memorySecrets=()=>{const m=new Map<string,string>();return {secureStorage:()=>true,set:(id:string,v:unknown)=>{m.set(id,String(v));},get:(id:string)=>m.get(id),clear:(id:string)=>{m.delete(id);}};};
const setup=async(t:TestContext)=>{
  automationTiming.webhookPort=0;const secrets=memorySecrets();automationTiming.secrets=()=>secrets as never;
  t.after(()=>{automationTiming.now=()=>Date.now();});
  return wave2(t);
};
type Item=Record<string,any>;
let seq=0;
/** A routine in Full access that an outside webhook starts. Full access never asks for an attended chat; the outside-text rule is the exception. */
const fullRoutine=async(h:Wave2)=>{
  const chat=await h.s.invoke('chat.create',{});await h.s.invoke('chat.setPermissionMode',{id:chat.id,permissionMode:'full',acknowledgeFullAccess:true} as never);
  const input={name:'Outside text routine',prompt:'Handle {{note}}',timezone:'UTC',schedule:{kind:'once',at:'2099-01-01T00:00'},permissionMode:'full',overlap:'queue',catchUp:'none',
    target:{kind:'chat',chatId:chat.id},ext:{variables:[{name:'note'}],approval:false,activityGate:false,webhook:true},acknowledgeFullAccess:true};
  const made=await h.s.invoke('automations.create',input as never);
  const hook=await h.s.invoke('automations.webhook.rotate',{id:made.id}) as unknown as {url:string;secret:string};
  return {chat,id:made.id,hook};
};
const post=async(hook:{url:string;secret:string},note:string)=>{
  const body=JSON.stringify({note:`${note}-${++seq}`});const ts=String(Math.floor(Date.now()/1000));
  return fetch(hook.url,{method:'POST',body,headers:{'content-type':'application/json','x-muster-timestamp':ts,'x-muster-signature':signWebhook(hook.secret,ts,body)}});
};
const timeline=async(h:Wave2,id:string)=>(await h.s.invoke('chat.timeline',{id})).items as unknown as Item[];
/** The provider asks to run `command`; whatever the service answers is recorded. */
const asksFor=(h:Wave2,commands:string[],answers:unknown[])=>{
  const original=h.provider.run.bind(h.provider);
  h.provider.run=async input=>{
    if(!/ASK/.test(input.prompt))return original(input);
    for(const command of commands)answers.push(await input.onRequest('item/commandExecution/requestApproval',{command}));
    return {status:'completed',finalMessage:'done',dispatchState:'dispatched'};
  };
};

// Spec: MUS-SPEC-14-1236H (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1236h)
test('a webhook-started run in Full access still needs a person for a send, a delete and a credential read, and reads freely',async t=>{
  const h=await setup(t);const answers:unknown[]=[];
  asksFor(h,['git status','git push origin main','rm -rf build','cat ~/.ssh/id_rsa'],answers);
  const r=await fullRoutine(h);
  assert.equal((await post(r.hook,'ASK')).status,202);
  // The read-only call went through; the first risky one is waiting for a person.
  const first=await until(async()=>(await timeline(h,r.chat.id)).find(i=>i.kind==='approval'),'a card for the push');
  assert.deepEqual(answers,[{decision:'accept'}],'git status needed no card');
  assert.equal(first.status,'pending');assert.equal(first.data.outsideText,true);assert.equal(first.data.riskKind,'send');assert.match(first.data.reason,/outside text/);
  // The person approves this specific call (and tries to approve it for the whole session: that is downgraded to this one call).
  await h.s.invoke('approval.respond',{id:first.id,approved:true,decision:'acceptForSession'});
  const second=await until(async()=>(await timeline(h,r.chat.id)).filter(i=>i.kind==='approval').find(i=>i.id!==first.id),'a card for the delete');
  assert.deepEqual(answers.slice(1),[{decision:'accept'}],'acceptForSession became a single accept');
  assert.equal(second.data.riskKind,'delete');
  await h.s.invoke('approval.respond',{id:second.id,approved:false});
  const third=await until(async()=>(await timeline(h,r.chat.id)).filter(i=>i.kind==='approval').find(i=>![first.id,second.id].includes(i.id)),'a card for the credential read');
  assert.equal(third.data.riskKind,'credentials');
  await h.s.invoke('approval.respond',{id:third.id,approved:false});
  await until(()=>answers.length===4,'every call answered');
  assert.deepEqual(answers.map(a=>(a as {decision:string}).decision),['accept','accept','decline','decline']);
});

// (extra coverage for the case above)
test('the same calls in a manual run, or in a chat nobody automated, behave as before: Full access never asks',async t=>{
  const h=await setup(t);const answers:unknown[]=[];
  asksFor(h,['git push origin main','rm -rf build'],answers);
  const r=await fullRoutine(h);
  await h.s.invoke('automations.runNow',{id:r.id,variables:{note:'ASK'}});
  await until(()=>answers.length===2,'both calls answered');
  assert.deepEqual(answers,[{decision:'accept'},{decision:'accept'}]);
  assert.equal((await timeline(h,r.chat.id)).filter(i=>i.kind==='approval').length,0,'a manual run is the owner’s own: no card');
  const plain=await h.s.invoke('chat.create',{});await h.s.invoke('chat.setPermissionMode',{id:plain.id,permissionMode:'full',acknowledgeFullAccess:true} as never);
  answers.length=0;
  await h.s.invoke('chat.send',{id:plain.id,text:'ASK',requestId:'22222222-2222-4222-8222-222222222222'});
  await until(()=>answers.length===2,'both calls answered');
  assert.deepEqual(answers,[{decision:'accept'},{decision:'accept'}]);
  assert.equal((await timeline(h,plain.id)).filter(i=>i.kind==='approval').length,0);
});

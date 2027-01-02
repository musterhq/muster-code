/** #1318: a working Claude Code run never makes the provider list read "no provider". */
import assert from 'node:assert/strict';
import {test,type TestContext} from 'node:test';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {PassThrough} from 'node:stream';
import {EventEmitter} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {createAdapterCatalog} from '../src/runtime/adapters/index.ts';
import {claudeSignIn} from '../src/runtime/adapters/claude-auth.ts';
import {Validator} from '../src/runtime/adapters/shared.ts';
import {createProviderWatch} from '../src/runtime/provider-watch.ts';
import {noProviderPromptShown} from '../src/renderer/setupFlow.ts';
import type {ProvidersChange} from '../src/shared/domains/setup-protocol.ts';
import type {Chat,ProviderInfo} from '../src/shared/protocol.ts';

async function directory(t:TestContext){const path=await mkdtemp(join(tmpdir(),'muster-1318p-'));t.after(()=>rm(path,{recursive:true,force:true}));return path;}
/** A fake `claude` that answers --version and nothing else; no real CLI ever runs. */
const spawn=((_command:string,args:string[])=>{
  const child=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),stdin:new PassThrough(),kill(){}});
  setImmediate(()=>{const ok=args[0]==='--version';if(ok)child.stdout.write('2.1.0 (Claude Code)\n');child.stdout.end();child.stderr.end();child.emit('exit',ok?0:1,null);child.emit('close',ok?0:1,null);});
  return child;
}) as never;
const claudeRow=(catalog:ReturnType<typeof createAdapterCatalog>)=>catalog.instances().find(row=>row.info.id==='claude-code')!.info;

// Spec: MUS-SPEC-03-1318A (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-1318a)
test('Claude Code stays ready while a run rewrites its own .claude.json, and a sign-out found by the re-check still shows',async t=>{
  const home=await directory(t),meta=join(home,'.claude.json');
  await writeFile(meta,JSON.stringify({oauthAccount:{emailAddress:'someone@example.com'}}));
  let answer:()=>Promise<string>=async()=>'Account on this computer';
  const catalog=createAdapterCatalog({env:{MUSTER_CLAUDE_COMMAND:'/fake/bin/claude',PATH:''},home,spawn,customs:()=>[],localProbes:false,cliAgents:false,acpAgents:()=>undefined,claudeSignIn:()=>answer()});
  await catalog.ready();
  assert.equal(claudeRow(catalog).available,true,'signed in at start');
  // A running Claude Code saves its session state to ~/.claude.json many times per turn. Each write changes the file's stamp.
  let recheck=Promise.withResolvers<string>();
  answer=()=>recheck.promise;
  for(let write=1;write<=3;write++){
    await writeFile(meta,JSON.stringify({oauthAccount:{emailAddress:'someone@example.com'},projects:{[`/p${write}`]:{lastSessionId:`s${write}`}}}));
    const row=claudeRow(catalog);
    assert.equal(row.available,true,`still ready while its sign-in is re-checked after write ${write}`);
    assert.notEqual(row.status,'configured');
    assert.equal(row.checking,true,'marked as being re-checked, so detection lists again when the check ends');
  }
  recheck.resolve('Account on this computer');
  await catalog.ready();
  assert.equal(claudeRow(catalog).available,true);
  assert.equal(claudeRow(catalog).checking,undefined);
  // A real sign-out rewrites the same files; the re-check fails and the row says so.
  answer=async()=>{throw new Error('Claude Code is installed but not signed in.');};
  await writeFile(meta,JSON.stringify({}));
  claudeRow(catalog);
  await catalog.ready();
  const out=claudeRow(catalog);
  assert.deepEqual([out.available,out.status],[false,'error']);
  assert.match(out.error??'',/not signed in/);
});

// Spec: MUS-SPEC-03-1318B (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-1318b)
test('a re-check that keeps a ready answer still reaches the window once it ends, without another file change',async t=>{
  const dir=await directory(t),file=join(dir,'.claude.json');await writeFile(file,'{}');
  type Row='ready'|'rechecking'|'signed-out';
  let state:Row='ready';let settle=Promise.withResolvers<void>();
  const row=(s:Row):ProviderInfo=>({id:'claude-code',name:'Claude Code',identityMasked:'',available:s!=='signed-out',models:s==='signed-out'?[]:[{id:'claude-code/default',name:'Default'}],status:s==='signed-out'?'error':'ready',...(s==='rechecking'?{checking:true}:{})});
  const changes:ProvidersChange[]=[];
  const watch=createProviderWatch({paths:()=>[file],list:async()=>[row(state)],emit:change=>changes.push(change),settled:()=>settle.promise,intervalMs:60_000,debounceMs:5});
  t.after(()=>watch.dispose());
  await watch.start();
  assert.equal(changes.length,1);
  // Claude Code writes its file mid-run: the listing keeps it ready while the sign-in is re-checked, so nothing is announced.
  state='rechecking';await writeFile(file,'{"projects":{}}');watch.poll();await delay(40);
  assert.equal(changes.length,1,'a re-check that keeps the ready answer changes nothing in the window');
  // The re-check finds a real sign-out: the window learns it as soon as the check ends.
  state='signed-out';settle.resolve();
  for(let i=0;i<50&&changes.length<2;i++)await delay(10);
  assert.equal(changes.length,2,'the settled re-check is listed again without waiting for another file change or focus');
  assert.equal(changes[1]!.providers[0]!.available,false);
});

// Spec: MUS-SPEC-03-1318C (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-1318c)
test('a check that ends after a write still refreshes the window when the provider turns ready again',async t=>{
  const dir=await directory(t),file=join(dir,'auth.json');await writeFile(file,'{}');
  let checking=true;let settle=Promise.withResolvers<void>();
  const row=():ProviderInfo=>({id:'hybrow',name:'Hybrow',identityMasked:'',available:!checking,models:checking?[]:[{id:'m',name:'M'}],status:checking?'configured':'ready',...(checking?{checking:true}:{})});
  const changes:ProvidersChange[]=[];
  const watch=createProviderWatch({paths:()=>[file],list:async()=>[row()],emit:change=>changes.push(change),settled:()=>settle.promise,settleMs:5_000,intervalMs:60_000,debounceMs:5});
  t.after(()=>watch.dispose());
  checking=false;settle.resolve();await watch.start();
  assert.equal(changes.at(-1)!.providers[0]!.available,true);
  // A file change starts a fresh model listing: unavailable while it loads.
  checking=true;settle=Promise.withResolvers<void>();await writeFile(file,'{"x":1}');watch.poll();
  for(let i=0;i<50&&changes.at(-1)!.providers[0]!.available;i++)await delay(10);
  assert.equal(changes.at(-1)!.providers[0]!.available,false);
  checking=false;settle.resolve();
  for(let i=0;i<50&&!changes.at(-1)!.providers[0]!.available;i++)await delay(10);
  assert.equal(changes.at(-1)!.providers[0]!.available,true,'ready again once the listing ends, with no second file change');
});

// Spec: MUS-SPEC-03-1318D (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-1318d)
test('the Claude Code sign-in status check runs the claude Muster found, not whatever claude is first on Muster\'s own PATH',async t=>{
  const home=await directory(t),seen:string[]=[];
  assert.match(await claudeSignIn({env:{},home,platform:'linux',binary:'/home/someone/.local/bin/claude',authStatus:async binary=>{seen.push(binary);return true;}}),/claude auth status/);
  assert.deepEqual(seen,['/home/someone/.local/bin/claude']);
});

test('Validator: a kept ready answer is replaced by the re-check result, and an old key\'s late result is ignored',async()=>{
  const answers:Array<PromiseWithResolvers<string>>=[];
  const check=new Validator(()=>{const next=Promise.withResolvers<string>();answers.push(next);return next.promise;});
  assert.equal(check.current('a',{keepReady:true}).status,'pending','nothing to keep yet');
  answers[0]!.resolve('one');await check.settled();
  assert.equal(check.current('a',{keepReady:true}).value,'one');
  assert.equal(check.current('b',{keepReady:true}).value,'one','kept while the new key is checked');
  assert.equal(check.busy,true);
  assert.equal(check.current('c',{keepReady:true}).value,'one');
  answers[1]!.resolve('stale');answers[2]!.reject(new Error('signed out'));await check.settled();await delay(0);
  assert.deepEqual([check.current('c',{keepReady:true}).status,check.current('c').reason],['error','signed out']);
  assert.equal(check.current('d').status,'pending','without keepReady a new key starts from pending');
});

// Spec: MUS-SPEC-01-1318A (docs/spec/clauses/01-chat-and-composer.md#mus-spec-01-1318a)
test('the composer never asks to enable a provider while the chat runs or right after its provider answered',()=>{
  const now=Date.parse('2027-01-01T12:00:00Z');
  const chat=(status:Chat['status'],minutesAgo=0,extra:Partial<Chat>={})=>({status,updatedAt:new Date(now-minutesAgo*60_000).toISOString(),providerId:'claude-code',...extra});
  assert.equal(noProviderPromptShown(false,chat('idle',60),now),false,'a ready provider: never');
  for(const status of ['running','stopping','waiting','queued','reconnecting'] as const) assert.equal(noProviderPromptShown(true,chat(status),now),false,`not while ${status}`);
  assert.equal(noProviderPromptShown(true,chat('completed',0,{waits:{count:1} as Chat['waits']}),now),false,'not while it waits on background work');
  assert.equal(noProviderPromptShown(true,chat('completed',2),now),false,'not right after the provider answered');
  assert.equal(noProviderPromptShown(true,chat('completed',30),now),true,'a chat idle for a while with no ready provider asks');
  assert.equal(noProviderPromptShown(true,chat('failed',1),now),true,'a failed turn proves nothing about the provider');
  assert.equal(noProviderPromptShown(true,chat('idle',0,{providerId:undefined}),now),true,'a new chat with no provider asks');
});

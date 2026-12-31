// #1266: the delegation engine keeps a child per request, repairs a delegation a restart cut short, queues children past the
// working limit (gated on the machine), and batches children's reports into one wake for the parent.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import * as delegation from '../src/runtime/domains/delegation.ts';
import {chatOf,deferred,idIn,idle,notices,restart,send,settle,setup,timeline,until} from './fixtures/delegation-harness.ts';

type Seams=Parameters<typeof delegation.setDelegationSeamsForTests>[0];
/** Absent before #1266: the tests then run against the real machine and fail on their assertions. */
const seams=(value?:Seams)=>(delegation as {setDelegationSeamsForTests?:(value?:Seams)=>void}).setDelegationSeamsForTests?.(value);
/** The machine's pressure is pinned, so a test that is not about it does not depend on how busy the host is. */
const calm={pressure:()=>({level:'ok' as const})};
const crash=(point:string)=>(at:string)=>{if(at===point)throw new Error(`simulated crash at ${point}`);};
function wakesOf(dataDir:string,parentId:string){
  const db=new DatabaseSync(join(dataDir,'muster-agent.sqlite'),{readOnly:true});
  try{return db.prepare('SELECT state, child_ids FROM delegation_wakes WHERE parent_chat_id = ? ORDER BY generation').all(parentId) as {state:string;child_ids:string}[];}
  catch{return [];}finally{db.close();}
}

// Spec: MUS-SPEC-14-1266A (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1266a)
test('#1266 a retried delegate_task returns the same child: its id comes from the request, and the child gets its task once',async t=>{
  seams(calm);t.after(()=>seams());
  const {service,fake,chat}=await setup(t);
  const parent=await chat('Lead');
  const replies:{text:string;isError:boolean}[]=[];
  fake.script=async(input,tools)=>{
    if(input.chat.id===parent.id&&/Fan/.test(input.prompt)){
      for(let i=0;i<2;i++)replies.push(await tools.call('delegate_task',{prompt:'Audit the API.',title:'Audit API',client_request_id:'audit-api-1'}));
      // No client_request_id: a repeat of the same request in the same turn (a lost answer) is the same child too.
      for(let i=0;i<2;i++)replies.push(await tools.call('delegate_task',{prompt:'Audit the UI.',title:'Audit UI'}));
      return 'Started.';
    }
    return 'Audited.';
  };
  await send(service,parent.id,'Fan out the audits.');
  await until(()=>replies.length===4,'four delegate calls');
  for(const reply of replies)assert.equal(reply.isError,false,reply.text);
  const ids=replies.map(reply=>idIn(reply.text));
  assert.match(ids[0]!,/^dlg-[a-f0-9]{32}$/,'the id is derived, not random');
  assert.equal(ids[1],ids[0],'the retry names the same child');assert.equal(ids[3],ids[2]);
  assert.notEqual(ids[0],ids[2],'a different request is a different child');
  assert.match(replies[1]!.text,/This request started it already; it was not started again\./);
  assert.equal(ids[0],delegation.delegatedChildId(parent.id,'request:audit-api-1'));
  await until(()=>idle(service,parent.id),'parent idle');
  assert.equal((await service.invoke('delegation.children',{chatId:parent.id})).length,2,'two children, not four');
  for(const id of [ids[0]!,ids[2]!])assert.equal(fake.turns(id).length,1,'each child got its task once');
  const started=(await notices(service,parent.id,'delegated-task')).filter(row=>row.data?.state==='started');
  assert.equal(started.length,2);
});

// Spec: MUS-SPEC-14-1266B (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1266b)
test('#1266 a restart between creating a child and sending its task: the startup sweep sends it once, the parent is woken once, and a retry reuses the child',async t=>{
  seams(calm);t.after(()=>seams());
  const {dataDir,service,fake,chat}=await setup(t);
  const parent=await chat('Lead');
  let first={text:'',isError:false};
  seams({...calm,fault:crash('before-send')});
  fake.script=async(input,tools)=>{
    if(input.chat.id===parent.id){first=await tools.call('delegate_task',{prompt:'Write the release notes.',title:'Release notes',client_request_id:'notes-1'});return 'ok';}
    return 'never here before the restart';
  };
  await send(service,parent.id,'Start the notes.');
  await until(()=>first.text!=='','the delegate_task answer');
  assert.equal(first.isError,true,first.text);assert.match(first.text,/could not send it the task/);
  const childId=delegation.delegatedChildId(parent.id,'request:notes-1');
  assert.ok(await chatOf(service,childId),'the child chat exists');
  assert.equal(fake.turns(childId).length,0,'its task was not sent before the "crash"');
  await until(()=>idle(service,parent.id),'parent idle');
  service.dispose();
  seams(calm);

  const again=restart(t,dataDir);
  let retry={text:'',isError:false};
  again.fake.script=async(input,tools)=>{
    if(input.chat.id===childId)return 'Notes written: 3 sections.';
    if(/Retry/.test(input.prompt)){retry=await tools.call('delegate_task',{prompt:'Write the release notes.',title:'Release notes',client_request_id:'notes-1'});return 'ok';}
    return 'Thanks.';
  };
  await until(()=>again.fake.turns(childId).length===1,'the sweep sends the task');
  assert.match(again.fake.turns(childId)[0]!.prompt,/Write the release notes\./);
  await until(()=>again.fake.turns(parent.id).length===1,'the parent wakes with the report');
  assert.match(again.fake.turns(parent.id)[0]!.prompt,/a chat you delegated finished/);
  assert.match(again.fake.turns(parent.id)[0]!.prompt,/Notes written: 3 sections\./);
  await until(()=>idle(again.service,parent.id),'wake turn done');await settle(150);
  assert.equal(again.fake.turns(parent.id).length,1,'woken once');
  assert.equal(again.fake.turns(childId).length,1,'the task was sent once');
  await send(again.service,parent.id,'Retry the notes request.');
  await until(()=>retry.text!=='','the retried delegate_task');
  assert.equal(retry.isError,false,retry.text);assert.equal(idIn(retry.text),childId);
  assert.match(retry.text,/it was not started again/);
  await until(()=>idle(again.service,parent.id),'parent idle');await settle();
  assert.equal(again.fake.turns(childId).length,1,'the retry did not start it again');
  assert.equal((await again.service.invoke('delegation.children',{chatId:parent.id})).length,1);
  assert.equal((await notices(again.service,childId,'delegated-from')).length,1,'"Started by" once');
});

// Spec: MUS-SPEC-14-1266C (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1266c)
test('#1266 a restart after children settled but before their reports were sent resumes the parent once with both reports',async t=>{
  seams(calm);t.after(()=>seams());
  const {dataDir,service,fake,chat}=await setup(t);
  const parent=await chat('Lead');
  const ids:string[]=[];const gates=[deferred(),deferred()];
  fake.script=async(input,tools)=>{
    if(input.chat.id===parent.id&&/Start/.test(input.prompt)){for(const name of ['Check links','Check images'])ids.push(idIn((await tools.call('delegate_task',{prompt:`${name} on the site.`,title:name})).text));return 'Started.';}
    if(/Check links/.test(input.prompt)){await gates[0]!.promise;return 'All 12 links work.';}
    if(/Check images/.test(input.prompt)){await gates[1]!.promise;return 'Two images are missing alt text.';}
    return 'ok';
  };
  await send(service,parent.id,'Start both checks.');
  await until(()=>ids.length===2&&ids.every(Boolean),'two children');
  await until(()=>idle(service,parent.id),'parent idle');
  seams({...calm,fault:crash('before-report')});
  for(const gate of gates)gate.resolve();
  await until(async()=>(await chatOf(service,ids[0]!))?.status==='completed'&&(await chatOf(service,ids[1]!))?.status==='completed','both children done');
  await settle(150);
  assert.equal(fake.turns(parent.id).length,1,'the "crash" came before any report was sent');
  service.dispose();
  seams(calm);

  const again=restart(t,dataDir);
  again.fake.script=()=>'Read both.';
  await until(()=>again.fake.turns(parent.id).length===1,'the parent is resumed');
  const wake=again.fake.turns(parent.id)[0]!.prompt;
  assert.match(wake,/Muster: 2 chats you delegated finished\./);
  assert.match(wake,/All 12 links work\./);assert.match(wake,/Two images are missing alt text\./);
  await until(()=>idle(again.service,parent.id),'resume done');await settle(200);
  assert.equal(again.fake.turns(parent.id).length,1,'one resume for both reports');
  const finished=(await notices(again.service,parent.id,'delegated-task')).filter(row=>row.data?.state==='finished').map(row=>row.text).sort();
  assert.deepEqual(finished,['Check images finished','Check links finished'],'each "finished" row once');
  assert.deepEqual(wakesOf(dataDir,parent.id).map(row=>row.state),['delivered']);
});

// Spec: MUS-SPEC-14-1266D (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1266d)
test('#1266 resuming a parent after restarts is capped: after three resumes that crashed, the next start does not resume it',async t=>{
  seams(calm);t.after(()=>seams());
  const warn=console.warn,warned:string[]=[];console.warn=(...args:unknown[])=>{warned.push(args.map(String).join(' '));};t.after(()=>{console.warn=warn;});
  const {dataDir,service,fake,chat}=await setup(t);
  const parent=await chat('Lead');
  let childId='';const gate=deferred();
  fake.script=async(input,tools)=>{
    if(input.chat.id===parent.id&&/Start/.test(input.prompt)){childId=idIn((await tools.call('delegate_task',{prompt:'Index the docs.',title:'Index'})).text);return 'Started.';}
    if(/Index the docs/.test(input.prompt)){await gate.promise;return 'Indexed 40 pages.';}
    return 'ok';
  };
  await send(service,parent.id,'Start indexing.');
  await until(()=>!!childId&&idle(service,parent.id),'parent idle');
  seams({...calm,fault:crash('before-report')});
  gate.resolve();
  await until(async()=>(await chatOf(service,childId))?.status==='completed','child done');await settle(150);
  assert.equal(fake.turns(parent.id).length,1);
  service.dispose();
  // Three starts in a row each try to resume the parent and "crash" doing it.
  for(let boot=0;boot<3;boot++){
    const crashed=restart(t,dataDir),before=warned.length;
    await until(()=>warned.slice(before).some(line=>/\[delegation\] resuming .* failed: simulated crash/.test(line)),`resume attempt ${boot+1}`);
    assert.equal(crashed.fake.turns(parent.id).length,0);
    crashed.service.dispose();
  }
  seams(calm);
  const before=warned.length,quiet=restart(t,dataDir);
  let read='';
  quiet.fake.script=async(input,tools)=>{if(/What did Index say/.test(input.prompt))read=(await tools.call('read_task',{id:childId})).text;return 'ok';};
  await until(()=>warned.slice(before).some(line=>/\[delegation\] not resuming .*: resumed 3 times in 10 minutes/.test(line)),'the sweep skips the resume');
  await settle(150);
  assert.equal(quiet.fake.turns(parent.id).length,0,'not resumed a fourth time');
  await send(quiet.service,parent.id,'What did Index say?');
  await until(()=>read!=='','read_task');
  assert.match(read,/"Index" on Alpha One: finished\nFinal reply:\nIndexed 40 pages\./,'the result is still there to read');
});

// Spec: MUS-SPEC-14-1266E (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1266e)
test('#1266 children past the working limit wait in a queue gated on machine load, start in order, and only past the upper bound is one refused',async t=>{
  let load:{level:'ok'|'high';reason?:string}={level:'ok'};
  seams({maxActive:2,maxChildren:5,pressure:()=>load});t.after(()=>seams());
  // Registered before the service, so blocked children are released before it is disposed.
  const gates=new Map<string,ReturnType<typeof deferred<void>>>();t.after(()=>{for(const gate of gates.values())gate.resolve();});
  const {service,fake,chat}=await setup(t);
  const parent=await chat('Lead');
  const replies:{text:string;isError:boolean}[]=[];
  fake.script=async(input,tools)=>{
    if(input.chat.id===parent.id&&/Fan/.test(input.prompt)){for(let i=1;i<=6;i++)replies.push(await tools.call('delegate_task',{prompt:`Shard ${i} of the suite.`,title:`Shard ${i}`}));return 'ok';}
    if(input.chat.id===parent.id&&/Peek/.test(input.prompt)){replies.push(await tools.call('read_task',{id:idIn(replies[4]!.text)}));return 'ok';}
    if(/Shard \d of the suite/.test(input.prompt)){const gate=deferred();gates.set(input.chat.id,gate);await gate.promise;return `${input.chat.title} passed.`;}
    return 'ok';
  };
  await send(service,parent.id,'Fan out the suite.');
  await until(()=>replies.length===6,'six delegate calls');
  const ids=replies.map(reply=>idIn(reply.text));
  assert.deepEqual(replies.map(reply=>reply.isError),[false,false,false,false,false,true]);
  assert.match(replies[0]!.text,/^Started /);assert.match(replies[1]!.text,/^Started /);
  for(const n of [2,3,4])assert.match(replies[n]!.text,/^Queued [^ ]+ "Shard \d" on Alpha One: 2 chats you started are working \(at most 2 at once\), so it waits \(\d in line\)/);
  assert.match(replies[5]!.text,/5 chats you started are working or waiting to start \(at most 5\)/);
  assert.equal((await service.invoke('delegation.children',{chatId:parent.id})).length,5,'the refused one creates no chat');
  for(const id of ids.slice(2,5))assert.equal(fake.turns(id).length,0,`${id} waits`);
  // A slot frees: the first in line starts.
  await until(()=>gates.has(ids[0]!),'shard 1 working');gates.get(ids[0]!)!.resolve();
  await until(()=>fake.turns(ids[2]!).length===1,'shard 3 starts');
  assert.equal(fake.turns(ids[3]!).length,0);
  // Under memory pressure a freed slot is not filled while another child still works...
  load={level:'high',reason:'Memory pressure is high (0.4 GB of 16.0 GB available)'};
  await until(()=>gates.has(ids[1]!),'shard 2 working');gates.get(ids[1]!)!.resolve();
  await until(async()=>(await chatOf(service,ids[1]!))?.status==='completed','shard 2 done');await settle(300);
  assert.equal(fake.turns(ids[3]!).length,0,'held while the machine is under pressure');
  // ...and is filled once the pressure clears.
  load={level:'ok'};
  await until(()=>fake.turns(ids[3]!).length===1,'shard 4 starts when pressure clears');
  // Stopping a child that is still waiting means it never starts.
  await until(()=>idle(service,parent.id),'parent idle');
  const stopped=await fake.tools(parent.id).call('interrupt_task',{id:ids[4]!});
  assert.match(stopped.text,/Stopped 1 chat \(Shard 5\)/);
  await send(service,parent.id,'Peek at shard 5.');
  await until(()=>replies.length===7,'read_task');
  assert.match(replies[6]!.text,/"Shard 5": stopped before it started/);
  for(const id of [ids[2]!,ids[3]!]){await until(()=>gates.has(id),'working');gates.get(id)!.resolve();}
  await until(async()=>(await chatOf(service,ids[3]!))?.status==='completed','shard 4 done');await settle(200);
  assert.equal(fake.turns(ids[4]!).length,0,'the stopped one never started');
});

// Spec: MUS-SPEC-14-1266F (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1266f)
test('#1266 reports that arrive while the parent works are one queued wake when the provider cannot steer, delivered once',async t=>{
  seams(calm);t.after(()=>seams());
  const hold=deferred();t.after(()=>hold.resolve());
  const {dataDir,service,fake,chat}=await setup(t);
  const parent=await chat('Lead');fake.noSteer.add(parent.id);
  const ids:string[]=[];
  fake.script=async(input,tools)=>{
    if(input.chat.id===parent.id&&/Start/.test(input.prompt)){
      for(const name of ['Lint','Types','Unit'])ids.push(idIn((await tools.call('delegate_task',{prompt:`Run ${name} checks.`,title:name})).text));
      await hold.promise;return 'Started three.';
    }
    if(/Run (\w+) checks/.test(input.prompt))return `${/Run (\w+)/.exec(input.prompt)![1]} is clean.`;
    return 'Read all three.';
  };
  await send(service,parent.id,'Start the checks.');
  await until(async()=>{if(ids.length<3)return false;for(const id of ids)if((await chatOf(service,id))?.status!=='completed')return false;return true;},'three children done');
  await settle(150);
  assert.equal((await chatOf(service,parent.id))!.queue?.length,1,'one wake waits, not three');
  assert.equal(fake.turns(parent.id).length,1);
  hold.resolve();
  await until(()=>fake.turns(parent.id).length===2,'the parent reads the wake after its turn');
  const wake=fake.turns(parent.id)[1]!.prompt;
  assert.match(wake,/Muster: 3 chats you delegated finished\./);
  for(const name of ['Lint','Types','Unit'])assert.match(wake,new RegExp(`${name} is clean\\.`));
  await until(()=>idle(service,parent.id),'wake turn done');await settle(150);
  assert.equal(fake.turns(parent.id).length,2,'woken once');
  const reports=(await timeline(service,parent.id)).filter(item=>item.kind==='user'&&item.data?.kind==='delegation-report');
  assert.equal(reports.length,1);
  assert.deepEqual((reports[0]!.data?.children as {title:string}[]).map(child=>child.title),['Lint','Types','Unit']);
  assert.match(String(reports[0]!.data?.summary),/also Types finished, Unit finished/);
  const wakes=wakesOf(dataDir,parent.id);
  assert.deepEqual(wakes.map(row=>row.state),['delivered'],'marked delivered when the turn that carried it settled');
  assert.deepEqual(JSON.parse(wakes[0]!.child_ids),ids);
});

// Spec: MUS-SPEC-14-1266G (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1266g)
test('#1266 a report that arrives while the parent works is steered into its running turn when the provider allows it',async t=>{
  seams(calm);t.after(()=>seams());
  const hold=deferred();t.after(()=>hold.resolve());
  const {dataDir,service,fake,chat}=await setup(t);
  const parent=await chat('Lead');
  let childId='';
  fake.script=async(input,tools)=>{
    if(input.chat.id===parent.id&&/Start/.test(input.prompt)){childId=idIn((await tools.call('delegate_task',{prompt:'Measure the bundle.',title:'Bundle size'})).text);await hold.promise;return 'Done.';}
    if(/Measure the bundle/.test(input.prompt))return 'The bundle is 212 KB.';
    return 'ok';
  };
  await send(service,parent.id,'Start measuring.');
  await until(()=>fake.steers.length===1,'the report is steered');
  assert.equal(fake.steers[0]!.chatId,parent.id);
  assert.match(fake.steers[0]!.text,/a chat you delegated finished/);assert.match(fake.steers[0]!.text,/The bundle is 212 KB\./);
  assert.equal((await chatOf(service,parent.id))!.queue?.length??0,0,'nothing queued');
  hold.resolve();
  await until(()=>idle(service,parent.id),'parent turn done');await settle(150);
  assert.equal(fake.turns(parent.id).length,1,'no extra turn');
  const reports=(await timeline(service,parent.id)).filter(item=>item.kind==='user'&&item.data?.kind==='delegation-report');
  assert.equal(reports.length,1,'the steered report is marked as a report, not the user\'s words');
  assert.equal(reports[0]!.data?.childChatId,childId);assert.equal(reports[0]!.data?.summary,'The bundle is 212 KB.');
  assert.deepEqual(wakesOf(dataDir,parent.id).map(row=>row.state),['delivered']);
});

// Spec: MUS-SPEC-14-1266H (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1266h)
test('#1266 under machine pressure a child that waits on its own child is not deadlocked: the grandchild still starts',async t=>{
  seams({pressure:()=>({level:'high',reason:'CPU is saturated (load 40.0 on 8 cores)'})});t.after(()=>seams());
  const {service,fake,chat}=await setup(t);
  const parent=await chat('Lead');
  let result={text:'',isError:false};
  fake.script=async(input,tools)=>{
    if(input.chat.id===parent.id&&/Plan/.test(input.prompt)){result=await tools.call('delegate_task',{prompt:'Plan the migration, asking a helper to list the tables.',title:'Plan',wait:true,timeout_seconds:60});return 'ok';}
    if(/Plan the migration/.test(input.prompt)){const inner=await tools.call('delegate_task',{prompt:'List the tables.',title:'Tables',wait:true,timeout_seconds:60});return `Plan ready (${/Final reply:\n(.*)/.exec(inner.text)?.[1]??inner.text}).`;}
    if(/List the tables/.test(input.prompt))return '7 tables.';
    return 'ok';
  };
  await send(service,parent.id,'Plan the migration.');
  await until(()=>result.text!=='','the chain finishes');
  assert.equal(result.isError,false,result.text);
  assert.match(result.text,/Final reply:\nPlan ready \(7 tables\.\)\./);
});

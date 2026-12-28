import {check as domCheck} from './dom-check.ts';
import React from 'react';
import {createRoot} from 'react-dom/client';
import {applyThemeTokens,MUSTER_DARK,MUSTER_LIGHT} from '../src/shared/theme';
import '../src/renderer/styles.css';
import type {TimelineItem} from '../src/shared/protocol';
const params=new URLSearchParams(location.search),html=document.documentElement;
html.dataset.theme=params.get('theme')??'light';
applyThemeTokens(html,html.dataset.theme==='dark'?MUSTER_DARK:MUSTER_LIGHT);
const chat={id:'room',status:'running',title:'Release planning',archived:false,mode:'agent',draft:'Keep my message',updatedAt:new Date().toISOString()};
const snapshot=()=>({version:1,chats:[chat],folders:[],projects:[],activeChatId:chat.id,
 attention:{totalRequests:1,chats:[{chatId:'child',chatTitle:'Reviewer',questionCount:1,approvalCount:0,requests:[{itemId:'live-source',kind:'question',createdAt:chat.updatedAt}]}]}});
const listeners=new Set<(e:any)=>void>();
let briefWrites=0,briefReads=0,rejectBrief=false;
 let requestedChecks:any;let latestBrief='',reviewed=false,delivered=false;
let reads=0;let wrongProject=false;
const replies:Array<{command:string;input:any}>=[];
let rejectNext=false,hold:Promise<void>|undefined;
window.muster={subscribe(fn){listeners.add(fn);return()=>{listeners.delete(fn);};},invoke:(async(command:string,input:any)=>{
 if(command==='project.team.brief'){
   if(input.chatId!=='room'||input.projectId!=='ops'||input.requestId!=='one')throw Error('Wrong scope');
   const write=input.action==='revise';
   if(write)briefWrites++;else briefReads++;
   if(write&&rejectBrief){rejectBrief=false;throw Error('Connection failed');}
   if(write){latestBrief=input.text;requestedChecks=input.checks;}
   if(requestedChecks?.include?.length)return {version:2,text:latestBrief,checks:requestedChecks,targets:[
    {taskId:'root',name:'Ira',status:'sent',verification:'matched',live:false},
    {taskId:'review',name:'Tara',status:'sent',verification:'mismatch',verificationNote:'1 excluded phrase is present',live:false}]};
   if(input.action==='retry')delivered=true;
   if(input.action==='keep'&&input.taskId==='draft'&&input.taskRevision===4&&input.version===1)reviewed=true;
   return {version:latestBrief?1:0,text:latestBrief,targets:[
    {taskId:'root',name:'Ira',status:latestBrief?'sent':'live',live:true},
    {taskId:'review',name:'Tara',status:delivered?'sent':latestBrief?'missed':'live',live:true},
    {taskId:'draft',name:'Noor',revision:4,reviewable:!!latestBrief&&!reviewed,status:reviewed?'reviewed':'earlier',live:false}]};
 }
 if(command==='paperclip.task'){
   reads++;
   return {task:{id:input.id,projectId:wrongProject?'other':'ops',assigneeId:'member:c'},runs:[],mentionable:[],
     receipts:[{taskId:input.id,projectId:'ops',runId:'r-1',chatId:'run',agent:'Noor',tests:2,files:[{path:'docs/launch.md',added:4,removed:1}]},
       {taskId:'wrong',projectId:'other',runId:'bad',agent:'Other',tests:9,files:[{path:'private.txt'}]}]};
 }
 if(command==='app.snapshot')return snapshot();
 if(command==='chat.timeline')return {items:[],revision:0};
 if(command==='providers.list')return [];
 if(command==='question.respond'||command==='question.dismiss'){
   replies.push({command,input});
   if(rejectNext){rejectNext=false;throw Error('Not delivered');}
   await hold;
 }
 return {};
}) as any};
const row=(id:string,extra:Record<string,unknown>={}):TimelineItem=>({id,chatId:'room',kind:'question',status:'pending',text:'Which format?',createdAt:chat.updatedAt,
 data:{method:'item/tool/requestUserInput',nonBlocking:true,defaultAnswer:'A short post',questions:[{id:'answer',question:'Which format should I prepare?',header:'Format',options:[{label:'A short post'},{label:'A walkthrough'}],multiSelect:false,allowCustomAnswer:true}],...extra}});
const settle=()=>new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r())));
function expect(ok:unknown,reason:string){if(!ok)throw Error(reason);}
async function run(){
 const store=await import('../src/renderer/store');
 const {PendingQuestion}=await import('../src/renderer/components/PendingQuestion');
 await store.boot();
 const host=document.getElementById('root')!;
 host.style.cssText='padding:36px;background:var(--bg);color:var(--text);box-sizing:border-box';
 const root=createRoot(host);
 const render=async(item:TimelineItem,key=item.id)=>{root.render(<PendingQuestion key={key} item={item}/>);await settle();};
 const click=async(q:string)=>{const el=host.querySelector<HTMLElement>(q);if(!el)throw Error('Missing '+q);el.click();await settle();};
 const snapshotEvent=()=>listeners.forEach(fn=>fn({type:'snapshot',snapshot:snapshot()}));
 const el=(selector:string)=>{const node=host.querySelector<HTMLElement>(selector);if(!node)throw Error("Missing "+selector);return node;};
 const available=()=>host.querySelector('.pending-question-option input:enabled')!==null;
 const failures:string[]=[],passed:string[]=[];
 async function check(name:string,action:()=>Promise<void>){try{await domCheck(name,action);passed.push(name);}catch(e){failures.push(name+': '+String(e));}finally{hold=undefined;rejectNext=false;}}
 const {RecoveryNotice}=await import('../src/renderer/components/RecoveryNotice');
 const {GroupThread}=await import('../src/renderer/components/GroupThread');
 let opened='',profile='',retries=0;
 const sample=(id:string,kind:string,text:string,data:any)=>({id,kind,chatId:'room',text,data:{groupRequestId:'one',...data},createdAt:chat.updatedAt} as TimelineItem);
 const request=sample('u','user','Prepare the launch guide and check the release.',{groupTasks:['root']});
 const events=[request,
   sample('1','assistant','I split the release check and writing.',{taskId:'root',agentMemberId:'a',agentName:'Ira',agentAvatar:'frog',groupStage:'delegate'}),
   sample('2','notice','Started reviewing the build.',{taskId:'review',parentTaskId:'root',agentMemberId:'b',agentName:'Tara',agentAvatar:'panda',groupStage:'working'}),
   sample('3','assistant','The notes are ready.',{taskId:'draft',parentTaskId:'root',agentMemberId:'c',agentName:'Noor',agentAvatar:'sun',groupStage:'answer'}),
   sample('4','assistant','The build has no signed package.',{taskId:'review',parentTaskId:'root',agentMemberId:'b',agentName:'Tara',agentAvatar:'panda',groupStage:'blocked',groupProblem:'The signed build is missing.'}),
   sample('5','assistant','We can ship.',{taskId:'recap',parentTaskId:'root',agentMemberId:'a',agentName:'Ira',groupStage:'summary'}),
   sample('6','assistant','Private elsewhere',{taskId:'hidden',agentName:'Other',groupRequestId:'two',groupStage:'working'})];
 const tickets=new Map(['root','review','draft','hidden'].map((id,i)=>[id,{id,key:'OPS-'+(i+1),projectId:'ops',status:['todo','blocked','in_review','done'][i],title:['Release brief','Check release signature','Prepare launch guide','Unrelated'][i],assigneeLabel:['Ira','Tara','Noor','Other'][i],assigneeId:'member:'+['a','b','c','d'][i],blockedByIds:[]} as any]));
 const showMap=async(queued=false)=>{
   root.render(<GroupThread key={queued?'queued':'received'} requestId="one" projectId="ops" items={queued?[request]:events} tickets={tickets}
     onTask={id=>{opened=id;}} onAgent={id=>{profile=id;}}/>);await settle();
 };
 const showChat=async()=>{
   const message='The provider is temporarily unavailable (503). Request details are preserved.';
   root.render(<div style={{display:'grid',gap:14,width:'100%',minWidth:0}}>
     <PendingQuestion item={row('example')}/>
     <RecoveryNotice chat={{...chat,status:'interrupted',error:'Stopped.',recovery:{kind:'cancelled',reason:'Stopped.',retryable:false}} as any}/>
     <RecoveryNotice onRetry={async()=>{retries++;}} chat={{...chat,status:'failed',error:message,recovery:{kind:'failed',reason:message,retryable:true}} as any}/>
   </div>);await settle();await click('label:nth-of-type(2) span');
 };
 const editBrief=async()=>{
   await click('[data-brief-edit]');
   const field=el('[aria-label="Updated instructions"]') as HTMLTextAreaElement;
   Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(field,'Prepare a private preview only. Hold the public release.');
   field.dispatchEvent(new Event('input',{bubbles:true}));await settle();
   return field;
 };
 if(params.get('mode')==='capture'){
   if(['edit','updated','kept'].includes(params.get('shot')??'')){
     for(const id of ['root','review'])tickets.get(id).status='in_progress';
     events.splice(4,2);
   }
   if(params.get('shot')==='shortcut'){await showMap(true);return {ok:true};}
   if(['team','proof','edit','updated','kept'].includes(params.get('shot')??'')){await showMap();await click('.group-thread-trigger');
    if(['edit','updated','kept'].includes(params.get('shot')??'')){
      await editBrief();
      if(params.get('shot')!=='edit')await click('[data-brief-submit]');
      if(params.get('shot')==='kept'){
        await click('.brief-report button:last-child');await click('[data-work-item="draft"] [data-work-proof]');
        await click('.brief-check button');
      }
    }
    if(params.get('shot')==='proof'){await click('[data-work-filter="review"]');await click('[data-work-proof]');await settle();}
  }
   else await showChat();
   return {ok:true};
 }
 // Spec: MUS-SPEC-02-1147A (docs/spec/clauses/02-turns-streaming-and-queue.md#mus-spec-02-1147a)
 await check('keep everyday questions and recovery actions readable without alert strips',async()=>{
   await showChat();
   const cards=[...host.querySelectorAll<HTMLElement>('.chat-error-banner')];
   expect(cards.length===2 && cards.every(e=>getComputedStyle(e).backgroundColor==='rgba(0, 0, 0, 0)'),'full width alert paint');
   expect(!!el('.pending-question-option:has(input:checked)'),'selected label');
   expect(getComputedStyle(el('.pending-question-option')).minHeight!=='0px','small option target');
   expect(!!el('.chat-error-banner details')&&!!el('.chat-error-banner [data-error-detail]'),'missing details');
   await click('.chat-error-banner button');expect(retries===1,'retry missing');
   expect(host.scrollWidth<=host.clientWidth+1,'chat controls overflow');
 });
 // Spec: MUS-SPEC-12-1148B (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1148b)
 await check('review a request by owner and open only its linked blocker',async()=>{
   await showMap();expect(!el('.group-thread-trigger').innerText.includes('concluded'),'false success');
   await click('.group-thread-trigger');await click('[data-work-filter="blocked"]');
   expect(host.querySelectorAll('[data-work-item]').length===1,'wrong blocker count');
   await click('[data-work-item="review"] [data-work-ticket]');await click('[data-work-item="review"] [data-work-owner]');
   expect(opened==='review'&&profile==='b','wrong task or agent');
   expect(!host.innerText.includes('Private elsewhere')&&!host.innerText.includes('Unrelated'),'cross-request disclosure');
   expect(host.scrollWidth<=host.clientWidth+1,'team view overflow');
 });
 // Spec: MUS-SPEC-12-1148C (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1148c)
 await check('show a newly queued request before the first agent reply',async()=>{
   await showMap(true);expect(/queued/i.test(el('.group-thread-trigger').innerText),'no queue status');
   await click('.group-thread-trigger');
   expect(el('[data-work-item="root"]').innerText.includes('Ira')&&!host.innerText.includes('Noor'),'wrong team scope');
 });
 // Spec: MUS-SPEC-12-1148D (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1148d)
 await check('open evidence inside a team request and reject mismatched receipts',async()=>{
   await showMap();await click('.group-thread-trigger');await click('[data-work-filter="review"]');
   expect(reads===0,'expanded team eagerly fetched receipts');
   await click('[data-work-proof]');await settle();
   expect(reads===1&&host.innerText.includes('1 receipt')&&host.innerText.includes('docs/launch.md')&&host.innerText.includes('2 test commands'),'missing recorded evidence');
   expect(!host.innerText.includes('private.txt'),'unrelated receipt');
   await click('[data-work-proof]');wrongProject=true;await click('[data-work-proof]');await settle();
   expect(!host.innerText.includes('docs/launch.md')&&host.innerText.includes('unavailable'),'wrong workspace');
 });
 // Spec: MUS-SPEC-12-1154D (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1154d)
 await check('edit the current brief from the work map without losing a rejected change',async()=>{
   await render(row('before'));const baseline=briefReads;
   for(const id of ['root','review'])tickets.get(id).status='in_progress';
   events.splice(4,2);
   await showMap();expect(briefReads===baseline,'collapsed requests must not poll');
   await click('.group-thread-trigger');
   const field=await editBrief();
   expect(document.activeElement===field,'editor did not receive focus');
   rejectBrief=true;
   await click('[data-brief-submit]');
   expect(field.value.includes('private preview')&&host.querySelector('[role=alert]'),'failed edit lost');
   await click('[data-brief-submit]');
   expect(briefWrites===2&&host.innerText.includes('private preview')&&host.innerText.includes('Not received'),'missing receipt');
   expect(!host.innerText.includes('Unrelated')&&!host.innerText.includes('Private elsewhere'),'cross-request leak');
   expect(host.scrollWidth<=host.clientWidth+1,'brief overflow');
   await click('.brief-report button:last-child');
   expect(delivered&&!host.innerText.includes('Not received'),'retry did not refresh');
   wrongProject=false;
   await click('[data-work-item="draft"] [data-work-proof]');await settle();
   expect(host.innerText.includes('docs/launch.md'),'earlier work hidden');
   await click('.brief-check button');
   expect(reviewed&&host.innerText.includes('Kept for this update'),'review not linked');
   expect(host.scrollWidth<=host.clientWidth+1,'review overflow');
   await click('.group-thread-trigger');await click('.brief-shortcut');
   expect((el('[aria-label="Updated instructions"]') as HTMLTextAreaElement).value===latestBrief,'shortcut lost existing instructions');
   el('[aria-label="Updated instructions"]').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));await settle();
   expect(!host.querySelector('textarea')&&!!host.querySelector('.group-thread-panel'),'Escape should dismiss only the draft');
 });
 // Spec: MUS-SPEC-02-1144A (docs/spec/clauses/02-turns-streaming-and-queue.md#mus-spec-02-1144a)
 await check('choose an inline answer while unrelated attention is live',async()=>{
   const item=row('choice');await render(item);
   expect(available(),'choice disabled');
   await click('label:nth-of-type(2) span');
   expect(!!host.querySelector('input:checked'),'choice not selected');
   let release!:()=>void;hold=new Promise<void>(r=>{release=r;});
   await click('.pending-question-submit');snapshotEvent();await render(item,'remount');
   expect(!available(),'duplicate click possible while in flight');
   expect(replies.length===1&&replies[0]?.input.answers.answer.answers[0]==='A walkthrough','wrong choice');
   release();await settle();
 });
 // Spec: MUS-SPEC-02-1144B (docs/spec/clauses/02-turns-streaming-and-queue.md#mus-spec-02-1144b)
 await check('type or dismiss an inline question after a turn ends',async()=>{
   await render(row('refused',{answers:{answer:{answers:['Hold delivery']}},answerDeliveryError:'refused'}));
   expect(el('.pending-question-custom input') instanceof HTMLInputElement && (el('.pending-question-custom input') as HTMLInputElement).value==='Hold delivery','missing retained answer');
   expect(host.innerText.includes('Nothing was queued')&&available(),'refused answer looks delivered');
   await render({...row('prior',{delivered:'queued',answers:{answer:{answers:['A short post']}}}),status:'answered'});
   expect(!host.innerText.includes('Answer sent') && host.innerText.includes('queued'),'old queued card claims delivery');
   chat.status='completed';snapshotEvent();await render(row('custom'));
   const input=host.querySelector<HTMLInputElement>('.pending-question-custom input')!;
   expect(!input.matches(':disabled'),'custom answer disabled');
   const answer='पहले छोटा वीडियो बनाओ';
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value')!.set!.call(input,answer);
   input.dispatchEvent(new Event('input',{bubbles:true}));await settle();
   rejectNext=true;await click('.pending-question-submit');
   expect(input.value===answer&&!!host.querySelector('[role=alert]'),'lost the retry');
   await click('.pending-question-submit');
   expect(replies.at(-1)?.input.answers.answer.answers[0]===answer,'wrong custom answer');
   await render(row('dismiss'));await click('.pending-question-dismiss');
   expect(replies.at(-1)?.command==='question.dismiss'&&replies.at(-1)?.input.id==='dismiss','wrong dismissal');
   expect(store.getState().snapshot?.chats[0]?.draft==='Keep my message','chat draft changed');
 });
 // Spec: MUS-SPEC-02-1144C (docs/spec/clauses/02-turns-streaming-and-queue.md#mus-spec-02-1144c)
 await check('only a live source enables a delegated blocking question',async()=>{
   await render({...row('old'),status:'expired'});expect(!available(),'expired question enabled');
   await render(row('missing',{nonBlocking:false}));expect(!available(),'orphaned provider question enabled');
   const mirror=row('parent-copy',{nonBlocking:false,delegated:{itemId:'live-source',chatId:'child',title:'Reviewer'}});
   await render(mirror);expect(available(),'live delegated choice disabled');
   await click('.pending-question-option');await click('.pending-question-submit');
   expect(replies.at(-1)?.input.id==='parent-copy','the service must resolve the mirror');
 });
 // Spec: MUS-SPEC-12-1156E (docs/spec/clauses/12-projects-orgs-and-tasks.md#mus-spec-12-1156e)
 await check('edit text checks and inspect a hosted request before the first reply',async()=>{
   latestBrief='';reviewed=false;delivered=false;
   root.render(<GroupThread key="unbound" requestId="one" items={[request]}/>);await settle();
   expect(!host.querySelector('.brief-shortcut'),'unscoped action');
   root.render(<GroupThread key="hosted" requestId="one" projectId="ops" items={[request]}/>);await settle();
   await click('.group-thread-trigger');await editBrief();await click('[data-brief-checks]');
   const enter=async(name:string,t:string)=>{
     const input=el('[aria-label="'+name+'"]');
     Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value')!.set!.call(input,t);
     input.dispatchEvent(new Event('input',{bubbles:true}));await settle();
   };
   await enter('Must include','Internal draft');await enter('Must leave out','internal');
   expect((el('[data-brief-submit]') as HTMLButtonElement).disabled,'impossible checks accepted');
   await enter('Must leave out','Public release');await click('[data-brief-submit]');
   expect(requestedChecks.include[0]==='Internal draft'&&requestedChecks.exclude[0]==='Public release','checks lost');
   expect(host.innerText.includes('Text checks passed')&&host.innerText.includes('1 excluded phrase is present'),'delivery confused with compliance');
 });
 return {ok:failures.length===0&&passed.length===9,passed,failures};
}
(globalThis as any).testResult=run().catch(e=>({ok:false,reason:String(e)}));

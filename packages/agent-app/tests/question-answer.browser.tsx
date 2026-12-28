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
const replies:Array<{command:string;input:any}>=[];
let rejectNext=false,hold:Promise<void>|undefined;
window.muster={subscribe(fn){listeners.add(fn);return()=>{listeners.delete(fn);};},invoke:(async(command:string,input:any)=>{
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
 const available=()=>host.querySelector('.pending-question-option input:enabled')!==null;
 const failures:string[]=[],passed:string[]=[];
 async function check(name:string,action:()=>Promise<void>){try{await domCheck(name,action);passed.push(name);}catch(e){failures.push(name+': '+String(e));}finally{hold=undefined;rejectNext=false;}}
 if(params.get('mode')==='capture'){
   await render(row('example'));await click('label:nth-of-type(2)');return {ok:true};
 }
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
 return {ok:failures.length===0&&passed.length===3,passed,failures};
}
(globalThis as any).testResult=run().catch(e=>({ok:false,reason:String(e)}));

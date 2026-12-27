import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import React from 'react';
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import {test} from 'node:test';
const {parseHTML}=createRequire(import.meta.url)('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
const calls:{command:string;input:any}[]=[];
let listener:((e:any)=>void)|undefined;
const base:any={enabled:false,paused:false,waiting:0,sources:[],model:null,host:{kind:'muster',note:'This computer. Work pauses while it sleeps.'}};
let status:any={...base,state:'needs-setup',canReceive:false,nextStep:'Set up this agent’s inbox, then connect an app.'};
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,localStorage:{getItem(){return null;},setItem(){}}});
(window as any).muster={subscribe(fn:any){listener=fn;return()=>{listener=undefined;};},async invoke(command:string,input:any){
 calls.push({command,input});
 if(command==='automations.assistant.status')return status;
 if(command==='automations.assistant.enable'){status={...base,enabled:true,state:'needs-connection',canReceive:false,nextStep:'Connect an app so this agent can receive work.'};return {automationId:'a',url:'http://127.0.0.1:1/hooks/a',secret:'one-time-secret'};}
 if(command==='automations.assistant.pause'){status={...status,paused:true,state:'paused',canReceive:false,nextStep:'Paused. Nothing wakes this agent until you resume it. Incoming messages wait.'};return status;}
 if(command==='automations.assistant.resume'){status={...status,paused:false,state:'working',canReceive:true,nextStep:'Ready.'};return status;}
 if(command==='automations.assistant.connection'){status={...status,state:'needs-connection',canReceive:false,sources:[{...status.sources[0],state:'revoked'}]};return status;}
 throw Error('unexpected '+command);}};
const {AssistantReadiness}=await import('../src/renderer/components/AssistantReadiness');
const chat={id:'c1',title:'Mira',assistant:true} as any;
const tick=()=>new Promise(r=>setTimeout(r,15));
const click=async(label:RegExp)=>{const b=[...document.querySelectorAll('button')].find(x=>label.test((x.textContent??'')+(x.getAttribute('aria-label')??'')));assert.ok(b,'button '+label);flushSync(()=>(b as HTMLButtonElement).click());await tick();};

// Spec: MUS-SPEC-14-1084D (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1084d)
test('the agent profile guides setup, shows real readiness, pauses and resumes, and does not poll',async()=>{
 const root=createRoot(document.getElementById('root')!);
 flushSync(()=>root.render(<AssistantReadiness chat={chat}/>));await tick();
 let text=document.body.textContent!;
 assert.match(text,/Not set up/);assert.match(text,/Cannot receive work/);assert.doesNotMatch(text,/online|Can receive work/i);
 await click(/Set up inbox/);
 assert.match(document.body.textContent!,/not shown again/);
 assert.equal(document.querySelector<HTMLInputElement>('[aria-label="Connection secret"]')!.value,'one-time-secret');
 assert.match(document.body.textContent!,/No connection/);assert.match(document.body.textContent!,/Connect an app/);
 await click(/Done/);assert.equal(document.querySelector('[aria-label="Connection secret"]'),null,'the secret is dropped after it is acknowledged');
 status={...base,enabled:true,state:'working',canReceive:true,nextStep:'Ready.',sources:[{source:'mattermost',label:'Mattermost',account:'team',state:'connected',queueDepth:2}],freshUntil:new Date(Date.now()+3_600_000).toISOString()};
 listener?.({type:'automationsChanged',automations:[]});await tick();
 assert.match(document.body.textContent!,/Working/);assert.match(document.body.textContent!,/Can receive work/);assert.match(document.body.textContent!,/2 queued/);
 await click(/Pause/);
 assert.match(document.body.textContent!,/Paused/);assert.match(document.body.textContent!,/Cannot receive work/);
 assert.deepEqual(calls.filter(c=>c.command.endsWith('pause')).map(c=>c.input),[{chatId:'c1'}]);
 await click(/Resume/);assert.match(document.body.textContent!,/Working/);
 await click(/Revoke Mattermost team/);
 assert.match(document.body.textContent!,/Revoked/);assert.match(document.body.textContent!,/Cannot receive work/);
 const reads=calls.filter(c=>c.command==='automations.assistant.status').length;
 await new Promise(r=>setTimeout(r,200));
 assert.equal(calls.filter(c=>c.command==='automations.assistant.status').length,reads,'an idle profile makes no reads');
 root.unmount();
});

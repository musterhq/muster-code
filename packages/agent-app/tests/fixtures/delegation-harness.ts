// Delegation workflows (#44, #1266) and background waits (#1280): the real service with a fake provider whose turns call the muster_delegation tools
// over the real loopback host, exactly as the per-chat MCP process does. Synthetic data only, in a temporary data folder.
import assert from 'node:assert/strict';
import type {TestContext} from 'node:test';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAgentService} from '../../src/runtime/service.ts';
import type {ProviderAdapter,ProviderInput,ProviderResult} from '../../src/runtime/provider.ts';
import type {AgentEvent,Chat,TimelineItem} from '../../src/shared/protocol.ts';

export type Service=ReturnType<typeof createAgentService>;
export type Tools={call(tool:string,args?:Record<string,unknown>):Promise<{text:string;isError:boolean}>};
export type Script=(input:ProviderInput,tools:Tools)=>Promise<string|ProviderResult>|string|ProviderResult;

const info:ProviderAdapter['info']=()=>[
  {id:'alpha',name:'Alpha',available:true,identityMasked:'alpha',models:[{id:'alpha-1',name:'Alpha One'}]},
  {id:'beta',name:'Beta',available:true,identityMasked:'beta',models:[{id:'beta-1',name:'Beta One'}]},
];
const TOKEN='mcp_servers.muster_delegation.env.MUSTER_CHAT_TOKEN';
export async function directory(t:TestContext,prefix='muster-1266-'){const path=await mkdtemp(join(tmpdir(),prefix));t.after(()=>rm(path,{recursive:true,force:true}));return path;}
export async function until(check:()=>boolean|Promise<boolean>,label='condition'){for(let i=0;i<2500;i++){if(await check())return;await new Promise(resolve=>setTimeout(resolve,2));}assert.fail(`${label} not reached`);}
export function deferred<T=void>(){let resolve!:(value:T)=>void;const promise=new Promise<T>(r=>{resolve=r;});return {promise,resolve};}
export const settle=(ms=60)=>new Promise(resolve=>setTimeout(resolve,ms));

async function callTool(dataDir:string,chatId:string,chatToken:string,tool:string,args:Record<string,unknown>={}):Promise<{text:string;isError:boolean;status:number}> {
  const {url,token}=JSON.parse(await readFile(join(dataDir,'agent-tools','delegation','muster_delegation-endpoint.json'),'utf8'));
  const response=await fetch(url,{method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${token}`,'x-muster-chat-token':chatToken},body:JSON.stringify({chatId,tool,arguments:args})});
  if(!response.ok)return {text:'',isError:true,status:response.status};
  const body=await response.json() as {content:{text:string}[];isError?:boolean};
  return {text:body.content.map(part=>part.text).join('\n'),isError:body.isError===true,status:response.status};
}

/** `noSteer`: chats whose provider refuses a mid-turn message, so it waits in the queue. */
export function harness(dataDir:string){
  const inputs:ProviderInput[]=[],tokens=new Map<string,string>(),steers:{chatId:string;text:string}[]=[],stops:string[]=[],noSteer=new Set<string>();
  const active=new Map<string,(result:ProviderResult)=>void>();
  let script:Script=()=>'ok';
  const tools=(chatId:string):Tools=>({call:(tool,args={})=>callTool(dataDir,chatId,tokens.get(chatId)??'',tool,args)});
  const provider:ProviderAdapter={info,
    async run(input){
      inputs.push(input);
      const token=input.configOverrides?.[TOKEN];if(typeof token==='string')tokens.set(input.chat.id,token);
      const stopped=new Promise<ProviderResult>(resolve=>active.set(input.chat.id,resolve));
      const work=(async():Promise<ProviderResult>=>{const out=await script(input,tools(input.chat.id));if(typeof out!=='string')return out;if(out)input.onDelta(out);return {status:'completed',finalMessage:out};})();
      try{return await Promise.race([work,stopped]);}finally{active.delete(input.chat.id);}
    },
    async stop(chatId){stops.push(chatId);active.get(chatId)?.({status:'failed',finalMessage:'',dispatchState:'dispatched',recovery:{kind:'cancelled',retryable:false,reason:'Stopped.'}});return true;},
    async steer(chatId,text){if(!active.has(chatId)||noSteer.has(chatId))return false;steers.push({chatId,text});return true;},
    dispose(){}};
  return {provider,inputs,tokens,steers,stops,noSteer,tools,set script(value:Script){script=value;},
    turns:(chatId:string)=>inputs.filter(input=>input.chat.id===chatId)};
}
export type Fake=ReturnType<typeof harness>;

export async function setup(t:TestContext,options:{dataDir?:string;access?:Chat['permissionMode']}={}){
  const dataDir=options.dataDir??await directory(t),work=await directory(t,'muster-1266-work-');
  const fake=harness(dataDir),events:AgentEvent[]=[];
  const service=createAgentService({dataDir,provider:fake.provider,onEvent(event){events.push(event);}});t.after(()=>service.dispose());
  const folder=await service.invoke('folder.add',{path:work});
  const chat=async(title:string,access:Chat['permissionMode']=options.access??'workspace')=>{
    const created=await service.invoke('chat.create',{folderId:folder.id});
    await service.invoke('chat.update',{id:created.id,title});
    await service.invoke('chat.selectProvider',{id:created.id,providerId:'alpha',model:'alpha-1'});
    return service.invoke('chat.setPermissionMode',{id:created.id,permissionMode:access!,...(access==='full'?{acknowledgeFullAccess:true}:{})});
  };
  return {dataDir,service,fake,folder,chat,events};
}
/** A second service on the same data folder: Muster started again. */
export function restart(t:TestContext,dataDir:string){
  const fake=harness(dataDir),events:AgentEvent[]=[];
  const service=createAgentService({dataDir,provider:fake.provider,onEvent(event){events.push(event);}});t.after(()=>service.dispose());
  return {service,fake,events};
}
export const timeline=async(service:Service,id:string):Promise<TimelineItem[]>=>(await service.invoke('chat.timeline',{id})).items;
export const notices=async(service:Service,id:string,kind:string)=>(await timeline(service,id)).filter(item=>item.kind==='notice'&&item.data?.kind===kind);
export const chatOf=async(service:Service,id:string)=>(await service.invoke('app.snapshot',undefined)).chats.find(chat=>chat.id===id);
export const chatsTitled=async(service:Service,title:string)=>(await service.invoke('app.snapshot',undefined)).chats.filter(chat=>chat.title===title);
export const idIn=(text:string)=>/(?:Started|Queued) ([a-zA-Z0-9-]{8,}) /.exec(text)?.[1]??'';
export async function send(service:Service,id:string,text:string){return service.invoke('chat.send',{id,text,requestId:`req-${Math.random().toString(36).slice(2)}`});}
export const idle=async(service:Service,id:string)=>{const chat=await chatOf(service,id);return !!chat&&!['running','stopping','queued','waiting'].includes(chat.status);};

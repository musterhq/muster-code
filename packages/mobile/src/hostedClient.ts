import * as SecureStore from 'expo-secure-store';
import {hostedWorkspaceOrigin} from './hosted-workspace';
import type {MobileMethods,MobilePullReview} from './shared';

const SESSION_KEY='muster.hostedAssistant.session.v1';
export interface HostedAssistant {id:string;title:string;assistant?:true;status?:string;updatedAt?:string;model?:string;providerId?:string;folderId?:string;assistantAvatar?:string}
interface Snapshot {chats?:HostedAssistant[];folders?:Array<{id:string;path:string;name:string}>}
interface Rpc<T>{ok?:boolean;value?:T;error?:string;code?:string}
export interface HostedTimeline {revision:number;items:Array<{id:string;kind:string;text?:string;createdAt?:string;[key:string]:unknown}>}
export class HostedClientError extends Error { constructor(message:string,readonly status?:number,readonly code:'auth'|'unsupported'|'network'|'service'='service'){super(message);this.name='HostedClientError';} }
const originOf=(value:string)=>hostedWorkspaceOrigin(value)??(()=>{throw Error('Hosted assistant requires an HTTPS origin.');})();
let session:{origin:string;token:string}|null=null;
const secure={getItemAsync:(k:string)=>SecureStore.getItemAsync(k),setItemAsync:(k:string,v:string)=>SecureStore.setItemAsync(k,v),deleteItemAsync:(k:string)=>SecureStore.deleteItemAsync(k)};
function timeout(ms:number){const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),ms);return {signal:controller.signal,clear:()=>clearTimeout(timer)};}
async function request<T>(origin:string,path:string,init:RequestInit={},token?:string):Promise<T>{
  const clock=init.signal?null:timeout(15000);
  try{
    let response:Response;
    try{
      response=await fetch(origin+path,{
        ...init,redirect:'error',credentials:'omit',signal:init.signal??clock!.signal,
        headers:{accept:'application/json','content-type':'application/json',...(token?{authorization:'Bearer '+token}:{}),...init.headers},
      });
    }catch{
      throw new HostedClientError('Network request failed.',undefined,'network');
    }
    const body=await response.json().catch(()=>({})) as Rpc<T>;
    if(token && (session?.token!==token || session.origin!==origin)){
      throw new HostedClientError('Hosted session changed.',undefined,'auth');
    }
    if(response.status===401&&token){
      session=null;
      await secure.deleteItemAsync(SESSION_KEY);
    }
    if(!response.ok||body.ok!==true){
      const code=response.status===401||response.status===403?'auth':
        body.code==='unknown-command'?'unsupported':'service';
      throw new HostedClientError(body.error??'Could not complete the server request.',response.status,code);
    }
    return (body.value===undefined?body:body.value) as T;
  }finally{clock?.clear();}
}
async function current(){
  if(session)return session;
  const raw=await secure.getItemAsync(SESSION_KEY);if(!raw)return null;
  try{const saved=JSON.parse(raw) as {origin?:string;token?:string};if(!saved.origin||!saved.token)return null;session={origin:originOf(saved.origin),token:saved.token};return session;}catch{return null;}
}
export async function signIn(origin:string,username:string,password:string):Promise<void>{
  const base=originOf(origin), old=await current();
  const result=await request<{token:string}>(base,'/api/auth/token',{method:'POST',body:JSON.stringify({username,password,name:'Muster mobile assistant',ttl:'90d'})});
  if(!result.token)throw Error('Hosted server did not return a token.');
  await secure.setItemAsync(SESSION_KEY,JSON.stringify({origin:base,token:result.token}));session={origin:base,token:result.token};
  if(old&&old.token!==result.token)await revoke(old);
}
async function revoke(saved:{origin:string;token:string}):Promise<boolean>{
  const clock=timeout(10000);
  try{
    const response=await fetch(saved.origin+'/api/connect/revoke-current',{
      method:'POST',redirect:'error',credentials:'omit',
      headers:{authorization:'Bearer '+saved.token},signal:clock.signal,
    });
    return response.ok||response.status===401;
  }catch{return false;}finally{clock.clear();}
}
export async function sessionOrigin():Promise<string|null>{return (await current())?.origin??null;}
export async function restore():Promise<boolean>{
  const saved=await current();
  if(!saved)return false;
  try{
    await request(saved.origin,'/rpc',{method:'POST',body:JSON.stringify({command:'server.me',input:{}})},saved.token);
    return true;
  }catch{
    // A sleeping host or lost network does not invalidate a saved device session.
    return session===saved;
  }
}
export async function signOut():Promise<boolean>{
  const old=await current();
  await secure.deleteItemAsync(SESSION_KEY);
  session=null;
  return !old||await revoke(old);
}
export async function listAssistants():Promise<HostedAssistant[]>{const s=await current();if(!s)throw new HostedClientError('Hosted assistant is signed out.',undefined,'auth');try{const result=await request<{assistants?:HostedAssistant[]}>(s.origin,'/rpc',{method:'POST',body:JSON.stringify({command:'server.assistants.list',input:{}})},s.token);return (result.assistants??[]).filter(chat=>chat.assistant===undefined||chat.assistant===true);}catch(error){if(!(error instanceof HostedClientError&&error.code==='unsupported'))throw error;const snapshot=await request<Snapshot>(s.origin,'/rpc',{method:'POST',body:JSON.stringify({command:'app.snapshot',input:null})},s.token);return (snapshot.chats??[]).filter(chat=>chat.assistant===true);}}
export async function readAssistant(id:string,knownRevision?:number):Promise<HostedTimeline|null>{const s=await current();if(!s)throw new HostedClientError('Hosted assistant is signed out.',undefined,'auth');if(knownRevision!==undefined){try{const revision=await request<{revision:number}>(s.origin,'/rpc',{method:'POST',body:JSON.stringify({command:'chat.timelineRevision',input:{id}})},s.token);if(revision.revision===knownRevision)return null;}catch(error){if(!(error instanceof HostedClientError&&error.code==='unsupported'))throw error;}}return request<HostedTimeline>(s.origin,'/rpc',{method:'POST',body:JSON.stringify({command:'chat.timeline',input:{id}})},s.token);}
export async function sendAssistant(id:string,text:string){const s=await current();if(!s)throw Error('Hosted assistant is signed out.');return request(s.origin,'/rpc',{method:'POST',body:JSON.stringify({command:'chat.send',input:{id,text,requestId:`mobile-${Date.now()}-${Math.random().toString(36).slice(2)}`}})},s.token);}
export async function createAssistant(name:string){const s=await current();if(!s)throw Error('Hosted assistant is signed out.');return request<HostedAssistant>(s.origin,'/rpc',{method:'POST',body:JSON.stringify({command:'chat.create',input:{assistantName:name}})},s.token);}
export async function updateAssistant(id:string,assistantAvatar:string):Promise<HostedAssistant>{const s=await current();if(!s)throw new HostedClientError('Hosted assistant is signed out.',undefined,'auth');return request<HostedAssistant>(s.origin,'/rpc',{method:'POST',body:JSON.stringify({command:'chat.update',input:{id,assistantAvatar}})},s.token);}
export async function hostedModels():Promise<MobileMethods['chat.options']['result']['providers']>{
  const s=await current();if(!s)throw new HostedClientError('Hosted assistant is signed out.',undefined,'auth');
  const result=await request<any>(s.origin,'/rpc',{method:'POST',body:JSON.stringify({command:'providers.list',input:{}})},s.token);
  const providers=Array.isArray(result)?result:[];
  return providers.filter((provider:any)=>provider?.available===true&&typeof provider.id==='string').map((provider:any)=>({id:provider.id,name:bounded(provider.name||provider.id,160),models:Array.isArray(provider.models)?provider.models.filter((model:any)=>model?.hiddenByDefault!==true&&typeof model.id==='string').map((model:any)=>({id:model.id,name:bounded(model.name||model.id,200),images:model.images!==false})):[]})).filter((provider:any)=>provider.models.length);
}
export async function selectHostedModel(id:string,providerId:string,model:string):Promise<HostedAssistant>{
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(id)||!/^[A-Za-z0-9_.:-]{1,128}$/.test(providerId)||!model.trim()||model.length>256)throw new Error('Invalid hosted model selection.');
  const s=await current();if(!s)throw new HostedClientError('Hosted assistant is signed out.',undefined,'auth');
  return request<HostedAssistant>(s.origin,'/rpc',{method:'POST',body:JSON.stringify({command:'chat.selectProvider',input:{id,providerId,model:model.trim()}})},s.token);
}
export type HostedMonitoring=import('../../agent-app/src/shared/assistant-monitoring').AssistantMonitoringHealth;
export async function monitoring(chatId:string):Promise<HostedMonitoring>{
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(chatId))throw new Error('Invalid assistant.');
  const s=await current();if(!s)throw new HostedClientError('Hosted assistant is signed out.',undefined,'auth');
  return request<HostedMonitoring>(s.origin,'/rpc',{method:'POST',body:JSON.stringify({command:'automations.monitoring',input:{chatId}})},s.token);
}

const bounded=(value:unknown,max:number)=>typeof value==='string'?value.slice(0,max):'';
const count=(value:unknown,max:number)=>Number.isFinite(Number(value))?Math.max(0,Math.min(max,Math.trunc(Number(value)))):0;
/** Read a PR only through the authenticated server runtime and only from the assistant's visible bound folder. */
export async function reviewHostedPull(chatId:string,repo:string,number:number):Promise<MobilePullReview>{
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(chatId)||!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)||!Number.isInteger(number)||number<1||number>1_000_000_000)throw new Error('Invalid pull request reference.');
  const s=await current();if(!s)throw new HostedClientError('Hosted assistant is signed out.',undefined,'auth');
  const snapshot=await request<Snapshot>(s.origin,'/rpc',{method:'POST',body:JSON.stringify({command:'app.snapshot',input:null})},s.token);
  const chat=(snapshot.chats??[]).find(item=>item.id===chatId&&item.assistant===true);
  if(!chat)throw new Error('That assistant is not visible in the hosted workspace.');
  if(!chat.folderId)throw new HostedClientError('This hosted assistant has no bound folder.',undefined,'unsupported');
  const rpc=async<T>(command:string,input:unknown)=>request<T>(s.origin,'/rpc',{method:'POST',body:JSON.stringify({command,input})},s.token);
  const bound=(snapshot.folders??[]).some(folder=>folder.id===chat.folderId);if(!bound)throw new Error('The assistant’s bound folder is no longer visible.');
  const repository=await rpc<{nameWithOwner:string}>('github.repo',{folderId:chat.folderId});
  if(repository.nameWithOwner.toLowerCase()!==repo.toLowerCase())throw new Error('That repository is not bound to this assistant folder.');
  const [pr,checks,files]=await Promise.all([
    rpc<any>('github.pr.get',{folderId:chat.folderId,number}),
    rpc<any>('github.pr.checks',{folderId:chat.folderId,number}),
    rpc<any>('github.pr.files',{folderId:chat.folderId,number}),
  ]);
  const state=pr.state==='merged'||pr.state==='closed'?'closed':'open';
  return {number:count(pr.number,1_000_000_000),title:bounded(pr.title,512),body:bounded(pr.body,24_000),state:pr.state==='merged'?'merged':state,draft:pr.draft===true,author:bounded(pr.author,160),headRef:bounded(pr.headRef,256),baseRef:bounded(pr.baseRef,256),additions:count(pr.additions,10_000_000),deletions:count(pr.deletions,10_000_000),changedFiles:count(pr.changedFiles,100_000),checks:Array.isArray(checks?.items)?checks.items.slice(0,200).map((item:any)=>({name:bounded(item.name,256),status:bounded(item.status,64),conclusion:item.conclusion==null?null:bounded(item.conclusion,64)})):null,files:Array.isArray(files?.items)?files.items.slice(0,500).map((item:any)=>({path:bounded(item.path,1024),additions:count(item.additions,10_000_000),deletions:count(item.deletions,10_000_000)})):null,truncated:files?.truncated===true};
}

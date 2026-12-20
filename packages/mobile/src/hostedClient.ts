import * as SecureStore from 'expo-secure-store';
import {hostedWorkspaceOrigin} from './hosted-workspace';
import type {MobileMethods,MobilePullReview} from './shared';

const SESSION_KEY='muster.hostedAssistant.session.v1';
export interface HostedAssistant {id:string;title:string;assistant?:true;status?:string;updatedAt?:string;model?:string;providerId?:string;folderId?:string;assistantAvatar?:string}
interface Snapshot {chats?:HostedAssistant[];folders?:Array<{id:string;path:string;name:string}>}
interface Rpc<T>{ok?:boolean;value?:T;error?:string;code?:string}
export interface HostedTimeline {revision:number;items:Array<{id:string;kind:string;text?:string;createdAt?:string;[key:string]:unknown}>}
export class HostedClientError extends Error { constructor(message:string,readonly status?:number,readonly code:'auth'|'unsupported'|'network'|'service'|'stale'='service'){super(message);this.name='HostedClientError';} }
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

/** Team workspaces (#1078). A workspace is a server project. Every call is an existing command, scoped to one project id, and the
 *  server re-checks the signed-in person's access each time; nothing here widens what the server allows. */
export interface Workspace {id:string;name:string;role:'owner'|'editor'|'viewer';waiting:number}
export interface WorkspaceTicket {id:string;title:string;state:string;revision:number;updatedAt:string;needsYou?:boolean}
export interface WorkspaceReview {
  review?:{stage:number;stages:number;kind:'review'|'approval';approver:string;freshness:string;feedback?:string;lastDecision?:string};
  evidence:{summary:string[];files:{path:string;status:string}[];tests:number};
}
const PROJECT_ID=/^[A-Za-z0-9_-]{1,128}$/;
async function rpc<T>(command:string,input:unknown):Promise<T>{
  const s=await current();if(!s)throw new HostedClientError('Hosted assistant is signed out.',undefined,'auth');
  return request<T>(s.origin,'/rpc',{method:'POST',body:JSON.stringify({command,input})},s.token);
}
const scoped=(projectId:string,taskId?:string)=>{if(!PROJECT_ID.test(projectId)||(taskId!==undefined&&!PROJECT_ID.test(taskId)))throw new Error('Invalid workspace.');};
const freshnessOf=(stage:any)=>[stage.updatedAt,stage.stage,stage.round,stage.status,stage.history?.length??0].join('|');
export async function workspaces():Promise<Workspace[]>{
  const mine=await rpc<any[]>('server.projects.mine',{});
  const list=(Array.isArray(mine)?mine:[]).filter(p=>typeof p?.id==='string'&&PROJECT_ID.test(p.id)).slice(0,50);
  return Promise.all(list.map(async p=>{
    const summary=await rpc<any>('project.gov.summary',{projectId:p.id}).catch(()=>null);
    const waiting=Array.isArray(summary?.items)?summary.items.filter((i:any)=>i?.kind==='review'||i?.kind==='approval'||i?.kind==='question').length:0;
    const role=p.role==='owner'||p.role==='editor'?p.role:'viewer';
    return {id:p.id,name:bounded(p.name,120),role,waiting} as Workspace;
  }));
}
export async function workspaceTickets(projectId:string):Promise<WorkspaceTicket[]>{
  scoped(projectId);
  const [tasks,summary]=await Promise.all([rpc<any>('project.tasks.list',{projectId}),rpc<any>('project.gov.summary',{projectId}).catch(()=>null)]);
  const mine=new Set<string>((Array.isArray(summary?.items)?summary.items:[]).filter((i:any)=>i?.taskId).map((i:any)=>i.taskId));
  const hidden=new Set<string>(Array.isArray(summary?.hidden)?summary.hidden:[]);
  return (Array.isArray(tasks?.items)?tasks.items:[]).filter((t:any)=>typeof t?.id==='string'&&!hidden.has(t.id)).slice(0,200)
    .map((t:any)=>({id:t.id,title:bounded(t.title,200),state:bounded(t.state,40),revision:count(t.revision,1e9),updatedAt:bounded(t.updatedAt,40),...(summary?{needsYou:mine.has(t.id)}:{})}));
}
export async function workspaceReview(projectId:string,taskId:string):Promise<WorkspaceReview>{
  scoped(projectId,taskId);
  const [gov,detail]=await Promise.all([rpc<any>('project.gov.task',{projectId,taskId}),rpc<any>('paperclip.task',{id:taskId}).catch(()=>null)]);
  const stage=gov?.stage,mine=stage&&stage.approver?.kind==='user'&&(stage.status==='awaiting'||stage.status==='escalated');
  const last=stage?.history?.at?.(-1);
  const files:{path:string;status:string}[]=[];let tests=0;
  for(const receipt of Array.isArray(detail?.receipts)?detail.receipts:[]){
    tests+=count(receipt?.tests,100000);
    for(const f of Array.isArray(receipt?.files)?receipt.files:[])if(files.length<200&&typeof f?.path==='string'&&!/^(?:\/|[A-Za-z]:)|\.\.|[\\\0]/.test(f.path))files.push({path:bounded(f.path,300),status:bounded(f.status,20)});
  }
  const summary=[];if(files.length)summary.push(files.length+(files.length===1?' file changed':' files changed'));if(tests)summary.push(tests+(tests===1?' check ran':' checks ran'));
  return {review:mine?{stage:count(stage.stage,1000)+1,stages:count(stage.stages,1000),kind:stage.kind==='approval'?'approval':'review',approver:bounded(stage.approverName,80)||'You',freshness:freshnessOf(stage),
    ...(stage.feedback?{feedback:bounded(stage.feedback,500)}:{}),...(last?{lastDecision:bounded(last.by+' · '+(last.decision==='approved'?'Approved':'Changes requested')+(last.note?' · '+last.note:''),500)}:{})}:undefined,
    evidence:{summary,files,tests}};
}
/** Re-reads the review first: a decision is only sent for the review the person was looking at. */
export async function decideWorkspaceReview(projectId:string,taskId:string,input:{decision:'approve'|'request_changes';note:string;freshness:string}):Promise<void>{
  scoped(projectId,taskId);
  if(input.decision==='request_changes'&&!input.note.trim())throw new Error('Add a note for the changes you want.');
  const gov=await rpc<any>('project.gov.task',{projectId,taskId}),stage=gov?.stage;
  if(!stage||freshnessOf(stage)!==input.freshness||stage.approver?.kind!=='user')throw new HostedClientError('This review changed.',409,'stale');
  await rpc('project.tasks.decide',{projectId,id:taskId,decision:input.decision,note:input.note.trim().slice(0,4000)});
}
/** Describe a result; the server starts the work through its normal task path. */
export async function createWorkspaceRequest(projectId:string,text:string):Promise<void>{
  scoped(projectId);
  const body=text.trim().slice(0,3000);if(!body)throw new Error('Describe the result you want.');
  const task=await rpc<{id:string;revision:number}>('project.tasks.create',{projectId,title:body.split('\n')[0]!.slice(0,80),acceptance:body,dependencies:[]});
  await rpc('project.tasks.start',{projectId,id:task.id,revision:task.revision,requestId:`mobile-${Date.now()}-${Math.random().toString(36).slice(2)}`});
}

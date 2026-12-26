import * as SecureStore from 'expo-secure-store';
import {hostedInvite,hostedWorkspaceOrigin} from './hosted-workspace';
import type {MobileMethods,MobilePullReview} from './shared';
import {keyPrefixOf} from '../../agent-app/src/shared/domains/project-team-protocol.ts';
import {resolutionNote} from '../../agent-app/src/shared/run-result.ts';
import {plainFinding,planRows,planSummary,type PlanRow} from '../../agent-app/src/shared/lead-plan.ts';

const SESSION_KEY='muster.hostedAssistant.session.v1';
export interface HostedAssistant {id:string;title:string;assistant?:true;status?:string;updatedAt?:string;model?:string;providerId?:string;folderId?:string;assistantAvatar?:string}
interface Snapshot {chats?:HostedAssistant[];folders?:Array<{id:string;path:string;name:string}>}
interface Rpc<T>{ok?:boolean;value?:T;error?:string;code?:string}
export interface HostedTimeline {revision:number;items:Array<{id:string;kind:string;text?:string;createdAt?:string;[key:string]:unknown}>}
export class HostedClientError extends Error { constructor(message:string,readonly status?:number,readonly code:'auth'|'unsupported'|'network'|'service'|'stale'='service'){super(message);this.name='HostedClientError';} }
const originOf=(value:string)=>hostedWorkspaceOrigin(value)??(()=>{throw Error('Hosted assistant requires an HTTPS origin.');})();
let session:{origin:string;token:string}|null=null;
const sessionListeners=new Set<()=>void>();
/** Told whenever this phone signs in, signs out or loses its hosted session, so live updates can start or stop with it. */
export function onSessionChange(listener:()=>void):()=>void{sessionListeners.add(listener);return()=>{sessionListeners.delete(listener);};}
const sessionChanged=()=>{for(const listener of [...sessionListeners])try{listener();}catch{/* one listener never blocks another */}};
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
      await secure.deleteItemAsync(SESSION_KEY);sessionChanged();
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
  const result=await request<{token:string}>(base,'/api/auth/token',{method:'POST',body:JSON.stringify({username,password,name:'Muster mobile assistant',ttl:'90d',device:'phone'})});
  if(!result.token)throw Error('Hosted server did not return a token.');
  await secure.setItemAsync(SESSION_KEY,JSON.stringify({origin:base,token:result.token}));session={origin:base,token:result.token};sessionChanged();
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
  session=null;sessionChanged();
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
export type WorkspaceRole='owner'|'editor'|'viewer';
/** `signInAgain`: this phone signed in before its sign-in counted as the person, so a shared server will not take decisions from it. */
export interface Workspace {id:string;name:string;role:WorkspaceRole;waiting?:number;signInAgain?:true}
/** `id` is the server's ticket id, passed through untouched (deep links, decisions and alerts use it). `key` is the human name, PREFIX-number,
 *  built the way the desktop board, the CLI and insight build it; absent until the server has numbered the ticket. */
export interface WorkspaceTicket {id:string;key?:string;title:string;state:string;revision:number;updatedAt:string;needsYou?:boolean;
  /** What was asked for, who holds the ticket and what it waits on: the server's own fields, bounded. Absent when the server did not send them. */
  acceptance?:string;owner?:'agent'|'user';ownerId?:string;dependencies?:string[]}
export interface WorkspaceConflict {source:string;key:string;value:string;others:{value:string;tickets:string[]}[]}
export interface WorkspaceReview {
  review?:{stage:number;stages:number;kind:'review'|'approval';approver:string;freshness:string;feedback?:string;lastDecision?:string;/** Why the run did not finish: it can only be tried again. */problem?:string;
    /** What other tickets report differently. Approving keeps this ticket's value and needs a reason. */conflicts?:WorkspaceConflict[]};
  evidence:{summary:string[];files:{path:string;status:string}[];tests:number};
}
const PROJECT_ID=/^[A-Za-z0-9_-]{1,128}$/;
async function rpc<T>(command:string,input:unknown):Promise<T>{
  const s=await current();if(!s)throw new HostedClientError('Hosted assistant is signed out.',undefined,'auth');
  return request<T>(s.origin,'/rpc',{method:'POST',body:JSON.stringify({command,input})},s.token);
}
const scoped=(projectId:string,taskId?:string)=>{if(!PROJECT_ID.test(projectId)||(taskId!==undefined&&!PROJECT_ID.test(taskId)))throw new Error('Invalid workspace.');};
// What other tickets report is part of what was shown: a note must never become the reason for a disagreement the person did not see.
const freshnessOf=(stage:any)=>[stage.updatedAt,stage.stage,stage.round,stage.status,stage.history?.length??0,...(stage.conflicts?.length?[JSON.stringify(stage.conflicts)]:[])].join('|');
/** The server's own answer about this person: org role from server.me, project role from server.projects.mine. Anything
 *  missing or unrecognised is no access, and a viewer anywhere is a viewer here. */
async function access():Promise<{role:(id:string)=>WorkspaceRole|null;/** May start what the lead proposed: the project's owner or an admin. */leads:(id:string)=>boolean;signInAgain:boolean;projects:Array<{id:string;name:string;role:WorkspaceRole}>}>{
  const [me,mine]=await Promise.all([rpc<any>('server.me',{}),rpc<any>('server.projects.mine',{})]);
  const u=me?.user;
  if(typeof u?.id!=='string'||!u.id.trim()||!['owner','admin','member','viewer'].includes(u.role)||
    (u.status!==undefined&&u.status!=='active'))return {role:()=>null,leads:()=>false,signInAgain:false,projects:[]};
  const orgViewer=u.role==='viewer';
  const projects=(Array.isArray(mine)?mine:[]).filter(p=>typeof p?.id==='string'&&PROJECT_ID.test(p.id)&&(p.role==='owner'||p.role==='editor'||p.role==='viewer'))
    .slice(0,200).map(p=>({id:p.id as string,name:bounded(p.name,120),role:(orgViewer?'viewer':p.role) as WorkspaceRole}));
  const role=(id:string)=>projects.find(p=>p.id===id)?.role??null;
  // Only an explicit no counts: an older server does not say.
  return {role,leads:id=>role(id)==='owner'||(role(id)!==null&&(u.role==='owner'||u.role==='admin')),signInAgain:me.person===false,projects};
}
/** The person's current role in one workspace, or null when they no longer have access. Two calls, whatever the project count. */
export async function workspaceRole(projectId:string):Promise<WorkspaceRole|null>{scoped(projectId);return (await access()).role(projectId);}
/** The workspace list with how many requests wait on the person: three calls in all, however many projects there are. */
export async function workspaces():Promise<Workspace[]>{
  const [acc,snapshot]=await Promise.all([access(),rpc<any>('paperclip.snapshot',{}).catch(()=>null)]);
  const waiting=new Map<string,number>();
  for(const item of Array.isArray(snapshot?.inbox)?snapshot.inbox:[])
    if(typeof item?.projectId==='string'&&(item.kind==='review'||item.kind==='approval'||item.kind==='question'))waiting.set(item.projectId,(waiting.get(item.projectId)??0)+1);
  return acc.projects.slice(0,50).map(p=>({...p,...(snapshot?{waiting:waiting.get(p.id)??0}:{}),...(acc.signInAgain?{signInAgain:true as const}:{})}));
}
export async function workspaceTickets(projectId:string,workspaceName?:string):Promise<WorkspaceTicket[]>{
  scoped(projectId);
  const [tasks,summary,team]=await Promise.all([rpc<any>('project.tasks.list',{projectId,limit:200}),rpc<any>('project.gov.summary',{projectId}).catch(()=>null),rpc<any>('project.team.settings',{projectId}).catch(()=>null)]);
  const configured=typeof team?.keyPrefix==='string'&&/^[A-Z][A-Z0-9]{0,7}$/.test(team.keyPrefix)?team.keyPrefix:null;
  const prefix=configured??(workspaceName?.trim()?keyPrefixOf(workspaceName):null);
  const mine=new Set<string>((Array.isArray(summary?.items)?summary.items:[]).filter((i:any)=>i?.taskId).map((i:any)=>i.taskId));
  const hidden=new Set<string>(Array.isArray(summary?.hidden)?summary.hidden:[]);
  return (Array.isArray(tasks?.items)?tasks.items:[]).filter((t:any)=>typeof t?.id==='string'&&!hidden.has(t.id)).slice(0,200)
    .map((t:any)=>({id:t.id,...(prefix&&Number.isSafeInteger(t.seq)&&t.seq>0?{key:prefix+'-'+t.seq}:{}),title:bounded(t.title,200),state:bounded(t.state,40),revision:count(t.revision,1e9),updatedAt:bounded(t.updatedAt,40),...(summary?{needsYou:mine.has(t.id)}:{}),
      ...(typeof t.acceptance==='string'&&t.acceptance.trim()?{acceptance:bounded(t.acceptance,1500)}:{}),...(t.owner?.kind==='agent'||t.owner?.kind==='user'?{owner:t.owner.kind,...(typeof t.owner.id==='string'?{ownerId:bounded(t.owner.id,80)}:{})}:{}),
      ...(Array.isArray(t.dependencies)&&t.dependencies.length?{dependencies:t.dependencies.filter((d:unknown)=>typeof d==='string'&&PROJECT_ID.test(d)).slice(0,20)}:{})}));
}
export async function workspaceReview(projectId:string,taskId:string):Promise<WorkspaceReview>{
  scoped(projectId,taskId);
  const [gov,detail]=await Promise.all([rpc<any>('project.gov.task',{projectId,taskId}),rpc<any>('paperclip.task',{id:taskId,projectId}).catch(()=>null)]);
  const stage=gov?.stage,mine=stage&&stage.approver?.kind==='user'&&(stage.status==='awaiting'||stage.status==='escalated');
  const last=stage?.history?.at?.(-1);
  const files:{path:string;status:string}[]=[];let tests=0;
  for(const receipt of Array.isArray(detail?.receipts)?detail.receipts:[]){
    tests+=count(receipt?.tests,100000);
    for(const f of Array.isArray(receipt?.files)?receipt.files:[])if(files.length<200&&typeof f?.path==='string'&&!/^(?:\/|[A-Za-z]:)|\.\.|[\\\0]/.test(f.path))files.push({path:bounded(f.path,300),status:bounded(f.status,20)});
  }
  // A shared server keeps its tickets in PostgreSQL: the evidence is the ticket's current notes, at the revision the decision will name.
  const notes=Array.isArray(detail?.evidence?.entries)?detail.evidence.entries.filter((e:unknown)=>typeof e==='string').slice(0,10).map((e:string)=>bounded(plainFinding(e),200)):[];
  const summary:string[]=[...notes];if(files.length)summary.push(files.length+(files.length===1?' file changed':' files changed'));if(tests)summary.push(tests+(tests===1?' check ran':' checks ran'));
  const conflicts:WorkspaceConflict[]=(Array.isArray(stage?.conflicts)?stage.conflicts:[]).filter((x:any)=>typeof x?.source==='string'&&typeof x.key==='string'&&typeof x.value==='string').slice(0,20)
    .map((x:any)=>({source:x.source,key:x.key,value:x.value,others:(Array.isArray(x.others)?x.others:[]).slice(0,10).map((o:any)=>({value:bounded(o?.value,200),tickets:(Array.isArray(o?.tickets)?o.tickets:[]).slice(0,5).map((t:unknown)=>bounded(t,200))}))}));
  return {review:mine?{stage:count(stage.stage,1000)+1,stages:count(stage.stages,1000),kind:stage.kind==='approval'?'approval':'review',approver:bounded(stage.approverName,80)||'You',freshness:freshnessOf(stage),
    ...(typeof stage.problem==='string'&&stage.problem?{problem:bounded(stage.problem,300)}:{}),...(stage.feedback?{feedback:bounded(stage.feedback,500)}:{}),...(conflicts.length?{conflicts}:{}),...(last?{lastDecision:bounded(last.by+' · '+(last.decision==='approved'?'Approved':'Changes requested')+(last.note?' · '+last.note:''),500)}:{})}:undefined,
    evidence:{summary,files,tests}};
}
/** The always-on agents (persistent computers) that work in a workspace: what each is doing now, when it wakes next and what it has cost today. Read only.
 *  `null` when this server or this person cannot read them (older server, no PostgreSQL storage, no access): the screen then simply shows nothing. */
export type AgentState='working'|'waiting'|'needs-input'|'sleeping'|'quiet'|'paused'|'budget'|'revoked';
const AGENT_STATES:readonly string[]=['working','waiting','needs-input','sleeping','quiet','paused','budget','revoked'];
export interface WorkspaceAgent {id:string;/** The account its tickets are filed under. Absent from an older server. */account?:string;name:string;state:AgentState;doingNow:{taskId:string;title:string}|null;nextWake:{at:string;reason:'schedule'|'quiet-hours-end'}|null;costTodayMicro:number;dailyCapMicro:number|null}
export async function workspaceAgents(projectId:string):Promise<WorkspaceAgent[]|null>{
  scoped(projectId);
  let r:any;
  try{r=await rpc<any>('server.agents.status',{projectId});}
  catch(failure){if((failure as HostedClientError)?.code==='auth'&&(failure as HostedClientError).status===401)throw failure;return null;}
  if(!Array.isArray(r?.agents))return null;
  return r.agents.slice(0,50).filter((a:any)=>typeof a?.workerId==='string'&&AGENT_STATES.includes(a.state)).map((a:any)=>({
    id:a.workerId,...(typeof a.accountId==='string'?{account:a.accountId}:{}),name:bounded(a.name,80)||'Agent',state:a.state as AgentState,
    doingNow:typeof a.doingNow?.taskId==='string'?{taskId:a.doingNow.taskId,title:bounded(a.doingNow.title,200)}:null,
    nextWake:typeof a.nextWake?.at==='string'&&(a.nextWake.reason==='schedule'||a.nextWake.reason==='quiet-hours-end')?{at:bounded(a.nextWake.at,40),reason:a.nextWake.reason}:null,
    costTodayMicro:count(a.cost?.todayMicro,1e15),dailyCapMicro:a.cost?.dailyCapMicro==null?null:count(a.cost.dailyCapMicro,1e15)}));
}
/** A file a hosted worker handed in with a ticket's result. Never the bytes: the phone opens or saves it through a one-use link. */
export interface WorkspaceFile {id:string;name:string;size:number;sha256:string;state:'stored'|'too-large'|'removed'}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export async function workspaceFiles(projectId:string,taskId:string):Promise<WorkspaceFile[]>{
  scoped(projectId,taskId);
  const listed=await rpc<any>('paperclip.list',{kind:'artifacts'});
  const out:WorkspaceFile[]=[];
  for(const row of Array.isArray(listed?.rows)?listed.rows:[]){
    if(row?.projectId!==projectId||row?.taskId!==taskId)continue;
    for(const f of Array.isArray(row.files)?row.files:[]){
      if(out.length>=25)break;
      if(typeof f?.id!=='string'||!UUID.test(f.id)||typeof f.name!=='string'||!/^[0-9a-f]{64}$/.test(f.sha256??'')||!(f.state==='stored'||f.state==='too-large'||f.state==='removed'))continue;
      out.push({id:f.id,name:bounded(f.name,200),size:count(f.size,1e12),sha256:f.sha256,state:f.state});
    }
  }
  return out;
}
/** The address that downloads one file once: made by the server for this signed-in person, valid for about a minute, and joined to the
 *  server address the person already signed in to (never to anything the response names). Opening it in the system browser saves the file. */
export async function hostedFileLink(id:string):Promise<string>{
  if(!UUID.test(id))throw new Error('Invalid file.');
  const s=await current();if(!s)throw new HostedClientError('Hosted assistant is signed out.',undefined,'auth');
  const made=await rpc<{path?:unknown}>('server.output.link',{id});
  const path=typeof made?.path==='string'?made.path:'';
  if(!new RegExp('^/api/outputs/'+id+'\\?link=ol_[A-Za-z0-9_-]{43}$').test(path))throw new HostedClientError('The server did not return a valid download link.');
  return s.origin.replace(/\/+$/,'')+path;
}
/** Re-reads the review first: a decision is only sent for the review the person was looking at. */
export async function decideWorkspaceReview(projectId:string,taskId:string,input:{decision:'approve'|'request_changes';note:string;freshness:string}):Promise<void>{
  scoped(projectId,taskId);
  if(input.decision==='request_changes'&&!input.note.trim())throw new Error('Add a note for the changes you want.');
  const role=await workspaceRole(projectId);
  if(role!=='owner'&&role!=='editor')throw new HostedClientError('Your access changed.',403,'auth');
  const gov=await rpc<any>('project.gov.task',{projectId,taskId}),stage=gov?.stage;
  if(!stage||freshnessOf(stage)!==input.freshness||stage.approver?.kind!=='user')throw new HostedClientError('This review changed.',409,'stale');
  // Where tickets disagree, an approval records that this ticket's value stands and why, in the words the server checks.
  const said=input.decision==='approve'&&Array.isArray(stage.conflicts)&&stage.conflicts.length?resolutionNote(stage.conflicts,input.note):input.note.trim();
  await rpc('project.tasks.decide',{projectId,id:taskId,decision:input.decision,note:said.slice(0,4000),...(Number.isSafeInteger(stage.reviewedRevision)?{revision:stage.reviewedRevision}:{})});
}
/** What the lead of a shared project last said, and the plan that waits for a decision. `null` for a project without one (its work is not kept on the shared server). */
export interface WorkspaceLead {
  canApply:boolean;
  /** The newest message to the lead, and its answer without the plan's own code. `answering` until the turn has ended. */
  ask:string|null;reply:string|null;answering:boolean;
  /** Why the newest message got no answer, for example a model without credit. */
  problem:string|null;
  plan:{key:string;request:string|null;summary:string;rows:PlanRow[];otherChanges:number}|null;
  /** More plans that wait, besides the newest. */
  morePlans:number;
  /** Why an applied plan would not start yet. */
  held:'budget'|'paused'|null;
}
const leadWork=async(projectId:string):Promise<any|null>=>{
  try{const w=await rpc<any>('project.work',{projectId,activityLimit:1});return w?.capacity?w:null;}
  catch(failure){if((failure as HostedClientError)?.code==='unsupported')return null;throw failure;}
};
export async function workspaceLead(projectId:string):Promise<WorkspaceLead|null>{
  scoped(projectId);
  const [acc,work]=await Promise.all([access(),leadWork(projectId)]);
  if(!work)return null;
  const chatId=typeof work.coordinator?.chatId==='string'?work.coordinator.chatId as string:null;
  const [timeline,snapshot]=chatId?await Promise.all([rpc<any>('chat.timeline',{id:chatId}),rpc<any>('app.snapshot',null)]):[null,null];
  const items:any[]=Array.isArray(timeline?.items)?timeline.items:[],asked=items.map(i=>i?.kind).lastIndexOf('user');
  const said=items.slice(asked+1).filter(i=>i?.kind==='assistant'&&typeof i.text==='string').at(-1);
  const reply=said?bounded(said.text,12_000).replace(/```muster-tasks[\s\S]*?(?:```|$)/g,'').trim():'';
  const failed=said?undefined:items.slice(asked+1).filter(i=>i?.kind==='notice'&&i.status==='failed'&&typeof i.text==='string').at(-1);
  const status=(Array.isArray(snapshot?.chats)?snapshot.chats:[]).find((c:any)=>c?.id===chatId)?.status;
  const open=(Array.isArray(work.coordinator?.proposals)?work.coordinator.proposals:[]).filter((p:any)=>p?.state==='pending'&&typeof p.key==='string'&&Array.isArray(p.ops)).sort((a:any,b:any)=>String(b.createdAt).localeCompare(String(a.createdAt)));
  const newest=open[0],canApply=acc.leads(projectId),tasks:any[]=Array.isArray(work.tasks?.items)?work.tasks.items:[];
  const name=(ref:string)=>{const seq=/^#?(\d{1,9})$/.exec(ref.trim())?.[1],t=tasks.find(x=>seq?x.seq===Number(seq):x.id===ref||(ref.length>=8&&String(x.id).startsWith(ref)));return t?`${t.seq?`#${t.seq} `:''}“${bounded(t.title,80)}”`:null;};
  const rows=newest?planRows(newest.ops,{hosted:true,mine:canApply,name}):[],others=newest?newest.ops.filter((o:any)=>o?.op!=='create').length:0;
  return {canApply,ask:asked>=0?bounded(items[asked].text,500)||null:null,reply:reply||null,answering:['running','stopping','queued','waiting','reconnecting'].includes(status),problem:failed?bounded(failed.text,500):null,
    plan:newest?{key:newest.key,request:bounded(newest.request,300)||null,summary:planSummary(rows,others,'ticket'),rows,otherChanges:others}:null,morePlans:Math.max(0,open.length-1),
    held:work.capacity.budget?.reached?'budget':work.capacity.runPaused?'paused':null};
}
/** Whether the server lets this person start and stop work on this shared project (its owner or an admin): the server's own answer from
 *  `project.work`. False for a project whose work is not on the shared server, or when the server does not say. */
export async function workspaceControl(projectId:string):Promise<boolean>{
  scoped(projectId);
  return (await leadWork(projectId))?.capacity?.you?.canControl===true;
}
export interface TicketControlResult {changed:boolean}
/** The request that could not be confirmed. Asking again for the same ticket and action keeps its id, so a lost answer never acts twice. */
let pendingControl:{what:string;requestId:string}|null=null;
async function controlTicket(command:'cancel'|'restart',projectId:string,taskId:string):Promise<TicketControlResult>{
  scoped(projectId,taskId);
  const what=JSON.stringify([command,projectId,taskId]);
  if(pendingControl?.what!==what)pendingControl={what,requestId:newRequestId()};
  const r=await rpc<{changed?:unknown}>(`project.tasks.${command}`,{projectId,taskId,requestId:pendingControl.requestId});
  pendingControl=null;
  return {changed:r?.changed===true};
}
/** Cancel one open ticket. A worker already on it is refused from its next call and costs nothing more; the server decides who may (13-1430). */
export const cancelWorkspaceTicket=(projectId:string,taskId:string)=>controlTicket('cancel',projectId,taskId);
/** Put one cancelled ticket back on the board for a worker. */
export const restartWorkspaceTicket=(projectId:string,taskId:string)=>controlTicket('restart',projectId,taskId);
/** Apply or dismiss a plan the person was shown. The server decides who may, and applies one plan once. */
export async function decideLeadPlan(projectId:string,key:string,decision:'apply'|'dismiss'):Promise<void>{
  scoped(projectId);
  await rpc(`project.coordinator.${decision}`,{projectId,key});
}
const newRequestId=()=>`mobile-${Date.now()}-${Math.random().toString(36).slice(2)}`;
/** The message that could not be confirmed. Sending the same words again keeps its id, so a lost answer never becomes two requests to the lead. */
let unconfirmed:{what:string;requestId:string}|null=null;
/** Describe a result. On a shared project the lead gets it and proposes a plan; elsewhere the server starts the work through its normal task path. */
export async function createWorkspaceRequest(projectId:string,text:string):Promise<void>{
  scoped(projectId);
  const body=text.trim().slice(0,3000);if(!body)throw new Error('Describe the result you want.');
  const role=await workspaceRole(projectId);
  if(role!=='owner'&&role!=='editor')throw new HostedClientError('Your access changed.',403,'auth');
  if(await leadWork(projectId)){
    const {chatId}=await rpc<{chatId:string}>('project.coordinator.start',{projectId}),what=JSON.stringify([projectId,chatId,body]);
    if(unconfirmed?.what!==what)unconfirmed={what,requestId:newRequestId()};
    await rpc('chat.send',{id:chatId,text:body,requestId:unconfirmed.requestId});
    unconfirmed=null;return;
  }
  const task=await rpc<{id:string;revision:number}>('project.tasks.create',{projectId,title:body.split('\n')[0]!.slice(0,80),acceptance:body,dependencies:[]});
  await rpc('project.tasks.start',{projectId,id:task.id,revision:task.revision,requestId:newRequestId()});
}

/** server.teamPolicy.get. Only the exact contract counts; a missing command, an older server or a failed read is no policy. */
export interface TeamPolicy{personalAgents:boolean;showModelControls:boolean;canManage:boolean}
export async function teamPolicy():Promise<TeamPolicy|null>{
  try{
    const v=await rpc<any>('server.teamPolicy.get',{});
    if(!v||typeof v.personalAgents!=='boolean'||typeof v.showModelControls!=='boolean'||typeof v.canManage!=='boolean')return null;
    return {personalAgents:v.personalAgents,showModelControls:v.showModelControls,canManage:v.canManage};
  }catch(error){if(error instanceof HostedClientError&&error.code==='auth')throw error;return null;}
}

/** Joining from an invitation, in the app, through the server's existing invite endpoints. The link is a secret: it is used for
 *  these two requests only, never logged, stored or put in an error message. */
export interface InvitePreview{role:string;project:string|null;expiresAt:string}
function inviteParts(link:string){
  const found=hostedInvite(link);
  if(!found||!found.invite)throw new HostedClientError('This is not an invitation link.',undefined,'service');
  return {origin:found.origin,token:found.url.slice(found.origin.length+'/invite/'.length)};
}
export async function inspectInvite(link:string):Promise<InvitePreview>{
  const {origin,token}=inviteParts(link);
  const r=await request<any>(origin,'/api/invites/'+token,{method:'GET'});
  return {role:bounded(r.role,20),project:typeof r.project==='string'?bounded(r.project,120):null,expiresAt:bounded(r.expiresAt,40)};
}
export async function acceptInvite(link:string,input:{username:string;password:string;displayName?:string}):Promise<void>{
  const {origin,token}=inviteParts(link);
  // The server only takes a sign-up from its own origin; a phone has no page origin, so it names the server it is talking to.
  await request(origin,'/api/invites/'+token+'/accept',{method:'POST',headers:{origin},body:JSON.stringify({username:input.username,password:input.password,...(input.displayName?{displayName:input.displayName}:{})})});
  await signIn(origin,input.username,input.password);
}

/** One short-lived, single-use ticket for the live events socket, asked for over the same authenticated request every other call uses.
 *  The long-lived token never goes into a socket address: the address carries this ticket, which the server accepts once. */
export async function mintEventsTicket():Promise<{ticket:string;expiresInSeconds:number}>{
  const v=await rpc<any>('server.events.ticket',{});
  if(typeof v?.ticket!=='string'||!/^mt_[A-Za-z0-9_-]{43}$/.test(v.ticket))throw new HostedClientError('The server did not return a ticket.',undefined,'unsupported');
  return {ticket:v.ticket,expiresInSeconds:count(v.expiresInSeconds,30)};
}
/** wss://host/events?ticket=… for the signed-in server. The scheme follows the server's: https is wss, and the one http the app
 *  accepts (a loopback test server) is ws. */
export async function eventsAddress(ticket:string):Promise<string>{
  const s=await current();if(!s)throw new HostedClientError('Hosted assistant is signed out.',undefined,'auth');
  return s.origin.replace(/^http(s?):/,'ws$1:')+'/events?ticket='+encodeURIComponent(ticket);
}

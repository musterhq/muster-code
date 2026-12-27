import type {WorkspaceTask} from '../shared/domains/paperclip-protocol';
import {LOCAL_OWNER_ID,type MemberAccess,type ProjectMember} from '../shared/domains/project-team-protocol';
import {isWebHost,serverBridge} from './webHost';

const FINISHED:ReadonlySet<string>=new Set(['done','cancelled']);
export const TICKET_LABEL:Record<string,string>={backlog:'Backlog',todo:'To do',in_progress:'Working',in_review:'Needs review',blocked:'Blocked',done:'Done',cancelled:'Cancelled'};
/** Dependencies listed by name before the rest are counted. */
export const MAX_WAITING_NAMES=3;
export const MAX_EVIDENCE_ROWS=12;

export interface TicketSummary{running:number;needsReview:number;waiting:number;done:number;total:number}
/** One pass over the project's tickets: cancelled and hidden tickets are not part of the plan. */
export function summarize(tasks:readonly WorkspaceTask[]):TicketSummary{
  const byId=new Map(tasks.map(t=>[t.id,t]));
  const sum:TicketSummary={running:0,needsReview:0,waiting:0,done:0,total:0};
  for(const t of tasks){
    if(t.hidden||t.status==='cancelled')continue;
    sum.total++;
    if(t.status==='done'){sum.done++;continue;}
    if(t.status==='in_progress')sum.running++;
    else if(t.status==='in_review')sum.needsReview++;
    const w=waitingOn(t,byId);
    if(w.known.length+w.unknown>0)sum.waiting++;
  }
  return sum;
}
export function progressText(s:TicketSummary):string{
  const parts=[s.running>1?s.running+' running in parallel':s.running===1?'1 running':'',s.needsReview?s.needsReview+' to review':'',s.waiting?s.waiting+' waiting':'',s.done+' of '+s.total+' done'];
  return parts.filter(Boolean).join(' · ');
}
/** Unmet dependencies, as the runtime counts them: only a done dependency is met. One missing from the loaded page, or cancelled, still blocks. */
export function waitingOn(task:WorkspaceTask,byId:ReadonlyMap<string,WorkspaceTask>):{known:WorkspaceTask[];unknown:number}{
  const out={known:[] as WorkspaceTask[],unknown:0};
  if(FINISHED.has(task.status))return out;
  for(const id of task.blockedByIds){
    const dep=byId.get(id);
    if(!dep)out.unknown++;
    else if(dep.status!=='done')out.known.push(dep);
  }
  return out;
}
export function waitingLabel(w:{known:WorkspaceTask[];unknown:number}):string{
  const names=w.known.slice(0,MAX_WAITING_NAMES).map(t=>t.key),rest=w.known.length-names.length+w.unknown;
  if(!names.length)return rest?'Waiting on another ticket'+(rest>1?'s':''):'';
  return 'Waiting on '+names.join(', ')+(rest?' and '+rest+' more':'');
}
/** Whether a ticket has anything worth opening: it has been worked on, reviewed or finished. */
export const hasWork=(t:WorkspaceTask)=>t.live||t.startedAt!==null||t.status==='in_review'||t.status==='done'||t.status==='blocked'||t.status==='in_progress';

/** The one thing this viewer can do next. Null when it is not theirs: no decision for a viewer, none while a ticket still waits. */
export function nextAction(task:WorkspaceTask,canDecide:boolean):{label:string}|null{
  if(!canDecide)return null;
  if(task.status==='in_review')return {label:'Review'};
  if(task.status==='blocked'&&task.blockedByIds.length===0)return {label:'Unblock'};
  return null;
}

export interface Viewer{hosted:boolean;user:{id:string;role:string}|null}
export interface ViewerGrant {userId:string;canDecide:boolean}
export function currentViewer():Viewer{
  const user=serverBridge()?.info().user??null;
  return {hosted:isWebHost(),user:user?{id:user.id,role:user.role}:null};
}
/** The hosted server owns project grants. A roster name can be changed at any time. */
export function viewerCan(_members:readonly ProjectMember[],access:Readonly<Record<string,MemberAccess>>,viewer:Viewer,grant?:ViewerGrant):boolean{
  if(viewer.hosted){
    const user=viewer.user;
    return !!user?.id && ['member','admin','owner'].includes(user.role)
      && grant?.userId===user.id && grant.canDecide===true;
  }
  const owner=access[LOCAL_OWNER_ID];
  return !!owner?.active && (owner.canEdit||owner.canAdmin);
}

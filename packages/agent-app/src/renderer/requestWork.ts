import type {TimelineItem} from '../shared/protocol';
import type {WorkspaceTask} from '../shared/domains/paperclip-protocol';

export type Phase='blocked'|'working'|'review'|'queued'|'delegated'|'returned'|'done'|'cancelled'|'held';
export interface WorkItem {
  ticket:WorkspaceTask;
  phase:Phase;
  owner?:string;
  name:string;
  avatar?:string;
  note?:string;
  run?:string;
  depth:number;
}
export const phaseName:Record<Phase,string>={blocked:'Blocked',working:'Working',review:'Needs review',queued:'Queued',
  delegated:'Delegated',returned:'Returned',done:'Verified',cancelled:'Cancelled',held:'On hold'};
const str=(v:unknown)=>typeof v==='string'&&v?v:undefined;
export function indexRequests(items:readonly TimelineItem[]){
  const groups=new Map<string,TimelineItem[]>();
  for(const row of items){
    const key=str(row.data?.groupRequestId);
    if(!key)continue;
    const group=groups.get(key);
    if(group)group.push(row);else groups.set(key,[row]);
  }
  return groups;
}

// Only IDs linked by this request can appear. A task name, text mention,
// similar goal or shared owner never joins two conversations.
export function requestWork(rows:readonly TimelineItem[],tickets?:ReadonlyMap<string,WorkspaceTask>):WorkItem[]{
  if(!tickets?.size)return [];
  const linked=new Set<string>(),updates=new Map<string,TimelineItem>();
  const summaries=new Set<string>();
  const parents=new Map<string,string>();
  const unique=new Map<string,string>();
  for(const row of rows){
    const d=row.data;
    const task=str(d?.taskId),parent=str(d?.parentTaskId);
    const member=str(d?.agentMemberId),avatar=str(d?.agentAvatar);
    if(member&&avatar)unique.set(member,avatar);
    if(task){
      if(d?.groupStage==='summary'||d?.groupSummaryFor){summaries.add(task);continue;}
      linked.add(task);updates.set(task,row);
      if(parent)parents.set(task,parent);
    }
    if(Array.isArray(d?.groupTasks))for(const id of d.groupTasks)if(typeof id==='string')linked.add(id);
  }
  const work:WorkItem[]=[];
  for(const id of linked){
    const ticket=tickets.get(id);
    if(!ticket||ticket.hidden||summaries.has(id))continue;
    const event=updates.get(id),data=event?.data;
    const stage=str(data?.groupStage);
    const phase:Phase=ticket.status==='done'?'done':ticket.status==='cancelled'?'cancelled':
      ticket.held?'held':ticket.status==='blocked'||stage==='blocked'||ticket.blockedByIds?.length?'blocked':
      ticket.live||ticket.status==='in_progress'?'working':stage==='delegate'?'delegated':
      ticket.status==='in_review'||stage==='review'?'review':stage==='answer'?'returned':
      ticket.status==='backlog'?'held':stage==='working'?'working':'queued';
    const owner=ticket.assigneeId?.startsWith('member:')?ticket.assigneeId.slice(7):undefined;
    const name=ticket.assigneeLabel||str(data?.agentName)||'Not assigned';
    let depth=0,at=id;
    const seen=new Set([id]);
    while(depth<3){
      const parent=parents.get(at)??tickets.get(at)?.parentId;
      if(!parent||!linked.has(parent)||seen.has(parent))break;
      seen.add(parent);depth++;at=parent;
    }
    const note=phase==='blocked'?str(data?.groupProblem):undefined;
    work.push({ticket,phase,owner,name,avatar:owner?unique.get(owner):undefined,depth,note,run:str(data?.sourceChatId)});
  }
  return work;
}

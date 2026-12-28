import type {DatabaseSync} from 'node:sqlite';
import type {BriefScope,TeamBrief,BriefDelivery} from '../shared/domains/projects-protocol.ts';

// Kept with the assignments so a new revision and its generation number commit together.
// Only the latest directive applies. The conversation retains the earlier revisions.
export const BRIEF_SCHEMA = `
CREATE TABLE IF NOT EXISTS group_briefs (
 project_id TEXT NOT NULL, chat_id TEXT NOT NULL, request_id TEXT NOT NULL,
 version INTEGER NOT NULL, change_id TEXT NOT NULL, body TEXT NOT NULL,
 PRIMARY KEY(project_id,chat_id,request_id,version),
 UNIQUE(project_id,chat_id,request_id,change_id));
CREATE TABLE IF NOT EXISTS group_brief_delivery (
 project_id TEXT NOT NULL, task_id TEXT PRIMARY KEY, version INTEGER NOT NULL,
 run_chat_id TEXT NOT NULL, status TEXT NOT NULL);`;

export const directive=(version:number,body:string)=>
  `Updated instructions from the person who assigned this work (revision ${version}). These replace previous updates and override conflicting parts of the original request. Stay within the existing assignment and access. Report anything already done that conflicts with this change.\n${body}`;

type Receipt='reviewed'|'included'|'sending'|'sent'|'missed'|'uncertain';
export class TeamBriefs {
  constructor(private db:DatabaseSync){}
  private current(scope:BriefScope){
    return this.db.prepare(`SELECT version,body FROM group_briefs WHERE project_id=? AND chat_id=? AND request_id=? ORDER BY version DESC LIMIT 1`)
      .get(scope.projectId,scope.chatId,scope.requestId);
  }
  forTask(taskId:string){
    const row=this.db.prepare(`SELECT b.version,b.body,d.status,d.run_chat_id FROM group_assignments g
      JOIN group_briefs b USING(project_id,chat_id,request_id)
      LEFT JOIN group_brief_delivery d ON d.task_id=g.task_id AND d.version=b.version
      WHERE g.task_id=? ORDER BY b.version DESC LIMIT 1`).get(taskId);
    if(row)return {version:Number(row.version),text:String(row.body),status:row.status,run:row.run_chat_id};
  }
  read(scope:BriefScope):TeamBrief{
    const current=this.current(scope),version=Number(current?.version??0);
    const rows=this.db.prepare(`SELECT t.id,t.status,t.revision,t.run_chat_id,g.name,g.member_id,g.delivered,s.stage,s.summary_for,
      d.status AS receipt FROM group_assignments g JOIN tasks t ON t.id=g.task_id AND t.project_id=g.project_id
      JOIN group_steps s ON s.task_id=t.id AND s.project_id=t.project_id
      LEFT JOIN group_brief_delivery d ON d.task_id=t.id AND d.version=? AND d.run_chat_id=t.run_chat_id
      WHERE g.project_id=? AND g.chat_id=? AND g.request_id=? ORDER BY g.rowid`)
      .all(version,scope.projectId,scope.chatId,scope.requestId);
    if(!rows.length)throw Error('This request is no longer available in this conversation.');
    const targets=rows.map(r=>{
      const live=!r.delivered && (r.status==='running'||r.status==='needs-input');
      const queued=!r.delivered && r.status==='todo';
      const receipt=r.receipt as Receipt|null;
      let status:BriefDelivery;
      if(queued)status='next';
      else if(receipt)status=receipt==='sending'?'uncertain':receipt;
      else if(live)status=version?'missed':'live';
      else status=r.stage==='delegate'?'delegated':'earlier';
      const reviewable=version>0 && !!r.run_chat_id && ['implemented','review','verified'].includes(String(r.status))
        && ['earlier','missed','uncertain'].includes(status);
      return {taskId:String(r.id),revision:Number(r.revision),reviewable,name:String(r.name),status,live,summary:!!r.summary_for};
    });
    return {version,text:String(current?.body??''),targets};
  }
  revise(scope:BriefScope,expected:number,changeId:string,body:string){
    const keys=[scope.projectId,scope.chatId,scope.requestId];
    const prior=this.db.prepare('SELECT version,body FROM group_briefs WHERE project_id=? AND chat_id=? AND request_id=? AND change_id=?').get(...keys,changeId);
    if(prior){
      if(prior.body!==body||Number(prior.version)!==expected+1)throw Error('This update already has different instructions.');
      return false;
    }
    const current=this.read(scope);
    if(current.version!==expected)throw Error('The brief changed. Review the latest version before updating it.');
    if(current.text===body)return false;
    if(!current.targets.some(t=>t.live||t.status==='next'))throw Error('This work has ended. Send a new request in the conversation.');
    this.db.prepare('INSERT INTO group_briefs VALUES(?,?,?,?,?,?)').run(...keys,expected+1,changeId,body);
    return true;
  }
  keep(scope:BriefScope,version:number,taskId:string,revision:number){
    const brief=this.read(scope);
    if(!version || version!==brief.version)throw Error('The brief changed. Compare the result again.');
    const target=brief.targets.find(t=>t.taskId===taskId);
    if(!target?.reviewable || target.revision!==revision)throw Error('This result is not available for review. Reopen the latest evidence.');
    const run=this.db.prepare('SELECT run_chat_id FROM tasks WHERE id=? AND project_id=?').get(taskId,scope.projectId);
    if(!run?.run_chat_id)throw Error('The run is no longer available for review.');
    this.receipt(scope.projectId,taskId,version,String(run.run_chat_id),'reviewed');
  }
  receipt(projectId:string,taskId:string,version:number,run:string,status:Receipt){
    // An old run or late transport result cannot replace a newer receipt.
    this.db.prepare(`INSERT INTO group_brief_delivery(project_id,task_id,version,run_chat_id,status)
      SELECT project_id,id,?,run_chat_id,? FROM tasks WHERE project_id=? AND id=? AND run_chat_id=?
      ON CONFLICT(task_id) DO UPDATE SET version=excluded.version,run_chat_id=excluded.run_chat_id,status=excluded.status
      WHERE excluded.version>group_brief_delivery.version OR
        (excluded.version=group_brief_delivery.version AND (excluded.run_chat_id!=group_brief_delivery.run_chat_id
         OR (group_brief_delivery.status!='reviewed' AND (excluded.status IN ('included','reviewed') OR group_brief_delivery.status!='included'))))`).run(version,status,projectId,taskId,run);
  }
  outdated(taskId:string,chatId:string|null){
    const b=this.forTask(taskId);
    return !!b && (b.run!==chatId||!['included','sent','reviewed'].includes(String(b.status)));
  }
}

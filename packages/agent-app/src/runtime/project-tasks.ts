import {BRIEF_SCHEMA,TeamBriefs} from './team-brief.ts';
import {assertConsistentEvidence} from './task-evidence.ts';
import {GROUP_SCHEMA,groupPrompt,settleGroup,type Capabilities} from './group-workflow.ts';
import type {ProjectMember} from '../shared/domains/project-team-protocol.ts';
import { DatabaseSync } from 'node:sqlite';
import {retryDelay,workerRequest} from './project-worker.ts';
import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { ChatPermissionMode, Folder, Project, ProjectChatReference, TaskStatus } from '../shared/protocol.ts';
import { LEGACY_STATUS, TASK_STATES, type AttemptStatus, type ProjectInstructions, type ProjectTaskRecord, type SchedulerSettings, type TaskAttempt, type TaskEdit, type TaskOwner, type TaskPriority, type TaskState, type TaskVerification, type VerificationKind } from '../shared/domains/projects-protocol.ts';

export type { TaskStatus };
export type ProjectTask = ProjectTaskRecord;
export const MAX_GROUP_MESSAGE = 32_768;
type NewTask = {projectId:string;title:string;acceptance:string;dependencies:string[];owner?:TaskOwner;priority?:TaskPriority;permissionMode?:ChatPermissionMode|null;budgetMinutes?:number|null;parentId?:string|null};
export interface ProjectDecision {id:string;projectId:string;title:string;rationale:string;author:string;scope:string;relatedTaskIds:string[];status:'active'|'superseded';supersededById:string|null;createdAt:string;updatedAt:string}
export interface ProjectActivity {id:string;projectId:string;actor:string;kind:string;summary:string;refId:string|null;createdAt:string}
export interface BoundedList<T> {items:T[];truncated:boolean}
export interface ProjectExport {schemaVersion:2;exportedAt:string;project:Project;folders:Folder[];chats:BoundedList<ProjectChatReference>;tasks:BoundedList<ProjectTask>;decisions:BoundedList<ProjectDecision>;activity:BoundedList<ProjectActivity>}
/** Who performed a write. The activity feed names them; 'user' is the person at the keyboard. */
export type Actor = 'user'|'agent'|'system'|'scheduler'|'coordinator'|'import';

/** A project's task list is read whole (a Paperclip import of a large org is thousands of tasks); the other lists stay at MAX_ROWS. */
const MAX_TASK_ROWS=10_000, MAX_ROWS=200, MAX_EVIDENCE=50, MAX_EVIDENCE_TOTAL=50_000, MAX_DEPS=50, MAX_ATTEMPTS=20, MAX_ARTIFACTS=50;
const MODES:readonly ChatPermissionMode[]=['read-only','workspace','full'];
const now=()=>new Date().toISOString();
const parse=(v:unknown):string[]=>{try{const r=JSON.parse(String(v));return Array.isArray(r)&&r.every(x=>typeof x==='string')?r:[]}catch{return[]}};
const parseVerification=(v:unknown):TaskVerification|null=>{if(typeof v!=='string')return null;try{const r=JSON.parse(v);return r&&typeof r==='object'&&typeof r.kind==='string'?r as TaskVerification:null}catch{return null}};
function bounded<T>(rows:T[],limit:number):BoundedList<T>{return {items:rows.slice(0,limit),truncated:rows.length>limit}}
const stateOf=(v:unknown):TaskState=>TASK_STATES.includes(v as TaskState)?v as TaskState:'todo';
function attempt(r:Record<string,unknown>):TaskAttempt{return {id:String(r.id),chatId:String(r.chat_id),runId:typeof r.run_id==='string'?r.run_id:null,trigger:(r.trigger as TaskAttempt['trigger'])??'user',startedAt:String(r.started_at),endedAt:typeof r.ended_at==='string'?r.ended_at:null,status:r.status as AttemptStatus,contextVersion:typeof r.context_version==='number'?r.context_version:r.context_version==null?null:Number(r.context_version),...(typeof r.error==='string'?{error:r.error}:{})}}
function decision(r:Record<string,unknown>):ProjectDecision{return {id:String(r.id),projectId:String(r.project_id),title:String(r.title),rationale:String(r.rationale),author:String(r.author),scope:String(r.scope),relatedTaskIds:parse(r.related_task_ids),status:r.status as ProjectDecision['status'],supersededById:typeof r.superseded_by_id==='string'?r.superseded_by_id:null,createdAt:String(r.created_at),updatedAt:String(r.updated_at)}}
function activity(r:Record<string,unknown>):ProjectActivity{return {id:String(r.id),projectId:String(r.project_id),actor:String(r.actor),kind:String(r.kind),summary:String(r.summary),refId:typeof r.ref_id==='string'?r.ref_id:null,createdAt:String(r.created_at)}}
const SCHEMA=`CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,title TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'todo',dependencies TEXT NOT NULL DEFAULT '[]',acceptance TEXT NOT NULL DEFAULT '',evidence TEXT NOT NULL DEFAULT '[]',revision INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,run_chat_id TEXT,run_request_id TEXT,run_error TEXT);CREATE INDEX IF NOT EXISTS tasks_project ON tasks(project_id,created_at);CREATE TABLE IF NOT EXISTS decisions(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,title TEXT NOT NULL,rationale TEXT NOT NULL DEFAULT '',author TEXT NOT NULL,scope TEXT NOT NULL DEFAULT '',related_task_ids TEXT NOT NULL DEFAULT '[]',status TEXT NOT NULL DEFAULT 'active',superseded_by_id TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);CREATE INDEX IF NOT EXISTS decisions_project ON decisions(project_id,created_at);CREATE TABLE IF NOT EXISTS activity(id TEXT PRIMARY KEY,project_id TEXT NOT NULL,actor TEXT NOT NULL,kind TEXT NOT NULL,summary TEXT NOT NULL,ref_id TEXT,created_at TEXT NOT NULL);CREATE INDEX IF NOT EXISTS activity_project ON activity(project_id,created_at);CREATE TABLE IF NOT EXISTS suspended_projects(project_id TEXT PRIMARY KEY,suspended_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY,task_id TEXT NOT NULL,project_id TEXT NOT NULL,chat_id TEXT NOT NULL,run_id TEXT,trigger TEXT NOT NULL DEFAULT 'user',started_at TEXT NOT NULL,ended_at TEXT,status TEXT NOT NULL,context_version INTEGER,error TEXT);CREATE INDEX IF NOT EXISTS attempts_task ON attempts(task_id,started_at);CREATE INDEX IF NOT EXISTS attempts_chat ON attempts(chat_id,status);
CREATE TABLE IF NOT EXISTS schedules(project_id TEXT PRIMARY KEY,auto_dispatch INTEGER NOT NULL DEFAULT 0,paused INTEGER NOT NULL DEFAULT 0,concurrency INTEGER NOT NULL DEFAULT 2,budget_minutes INTEGER NOT NULL DEFAULT 30,permission_mode TEXT NOT NULL DEFAULT 'workspace',updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS leases(task_id TEXT PRIMARY KEY,project_id TEXT NOT NULL,holder TEXT NOT NULL,expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS worker_delivery(
 task_id TEXT PRIMARY KEY,project_id TEXT NOT NULL,revision INTEGER NOT NULL,request_id TEXT NOT NULL,
 chat_id TEXT NOT NULL,phase TEXT NOT NULL,attempts INTEGER NOT NULL,due INTEGER,run_id TEXT);
CREATE INDEX IF NOT EXISTS worker_due ON worker_delivery(project_id,phase,due);
CREATE TRIGGER IF NOT EXISTS delete_worker AFTER DELETE ON tasks BEGIN DELETE FROM worker_delivery WHERE task_id=OLD.id; END;
CREATE TRIGGER IF NOT EXISTS stop_worker AFTER UPDATE OF status ON tasks
 WHEN OLD.status IN ('running','needs-input') AND NEW.status IN ('blocked','failed','cancelled')
 BEGIN UPDATE worker_delivery SET phase='dead' WHERE task_id=OLD.id AND chat_id=OLD.run_chat_id; END;
CREATE TABLE IF NOT EXISTS dispatch_receipts(task_id TEXT PRIMARY KEY,project_id TEXT NOT NULL,revision INTEGER NOT NULL,accepted_at INTEGER NOT NULL);CREATE INDEX IF NOT EXISTS receipts_project ON dispatch_receipts(project_id);
CREATE TABLE IF NOT EXISTS instructions(project_id TEXT NOT NULL,version INTEGER NOT NULL,text TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(project_id,version));
CREATE TABLE IF NOT EXISTS goal_versions(project_id TEXT NOT NULL,version INTEGER NOT NULL,goal TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(project_id,version));
CREATE TABLE IF NOT EXISTS context_packets(project_id TEXT NOT NULL,version INTEGER NOT NULL,hash TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(project_id,version));
CREATE TABLE IF NOT EXISTS coordinators(project_id TEXT PRIMARY KEY,chat_id TEXT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS group_assignments(project_id TEXT NOT NULL,chat_id TEXT NOT NULL,request_id TEXT NOT NULL,task_id TEXT PRIMARY KEY,member_id TEXT NOT NULL,name TEXT NOT NULL,fingerprint TEXT NOT NULL,delivered INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS group_pending ON group_assignments(task_id) WHERE delivered=0;
${GROUP_SCHEMA}
${BRIEF_SCHEMA}
CREATE INDEX IF NOT EXISTS group_match ON group_assignments(project_id,chat_id,fingerprint);
CREATE INDEX IF NOT EXISTS group_request ON group_assignments(project_id,chat_id,request_id);
CREATE TABLE IF NOT EXISTS team_plans(project_id TEXT NOT NULL,request_id TEXT NOT NULL,fingerprint TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(project_id,request_id));
CREATE TABLE IF NOT EXISTS group_aliases(project_id TEXT NOT NULL,chat_id TEXT NOT NULL,request_id TEXT NOT NULL,fingerprint TEXT NOT NULL,tasks TEXT NOT NULL,PRIMARY KEY(project_id,chat_id,request_id));
CREATE TABLE IF NOT EXISTS team_queue(project_id TEXT NOT NULL,task_id TEXT PRIMARY KEY,revision INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS team_by_project ON team_queue(project_id);
CREATE TABLE IF NOT EXISTS suggestion_task_keys(project_id TEXT NOT NULL,client_key TEXT NOT NULL,task_id TEXT NOT NULL,PRIMARY KEY(project_id,client_key));
CREATE TABLE IF NOT EXISTS task_seq(project_id TEXT PRIMARY KEY,last INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS coordinator_marks(project_id TEXT NOT NULL,key TEXT NOT NULL,state TEXT NOT NULL,error TEXT,created_at TEXT NOT NULL,PRIMARY KEY(project_id,key));`;
const TASK_COLUMNS=[['run_chat_id','TEXT'],['run_request_id','TEXT'],['run_error','TEXT'],['owner_kind',"TEXT NOT NULL DEFAULT 'agent'"],['owner_id',"TEXT NOT NULL DEFAULT 'agent'"],['priority','INTEGER NOT NULL DEFAULT 2'],['artifacts',"TEXT NOT NULL DEFAULT '[]'"],['verification','TEXT'],['permission_mode','TEXT'],['budget_minutes','INTEGER'],['blocked_by','TEXT'],['parent_id','TEXT'],['seq','INTEGER']] as const;
/** SQL twin of activityCategory() in project-team-protocol.ts. */
export const ACTIVITY_CATEGORY_SQL="CASE WHEN kind LIKE 'task.run-%' OR kind IN ('task.budget-exceeded','task.needs-input') THEN 'runs' WHEN kind LIKE 'task.%' THEN 'tasks' WHEN kind LIKE 'decision.%' THEN 'decisions' WHEN kind LIKE 'coordinator.%' OR kind='project.coordinator' THEN 'coordinator' WHEN kind LIKE 'memory.%' THEN 'memory' WHEN kind LIKE 'environment.%' THEN 'environment' WHEN kind LIKE 'chat.%' THEN 'chats' WHEN kind LIKE 'member.%' THEN 'members' ELSE 'project' END";
const STALE='Stale write — task was modified. Refresh and retry.';

/** #385: a finished run whose last message asks the person something is waiting for them, not implemented. */
export function endsWithQuestion(text?: string): boolean {
  const t = (text ?? '').replace(/```[\s\S]*?```/g, '').trim();
  if (!t) return false;
  return /\?[\s"'”’)*_\]]*$/.test(t) || /^[\s*_>#-]*(should i|shall i|want me to|do you want)\b/i.test(t);
}
/** An unfinished run: the last message ends on a question, or offers to do the next step ("Should I / Shall I / Want me to / Do you want / Would you like") in its closing paragraph. Builds on endsWithQuestion (#383). */
export function asksOpenQuestion(text?: string): boolean {
  if (endsWithQuestion(text)) return true;
  const t = (text ?? '').replace(/```[\s\S]*?```/g, '').trim();
  const last = t.split(/\n\s*\n/).pop() ?? '';
  return /\b(?:should i|shall i|want me to|do you want|would you like)\b/i.test(last);
}
export class ProjectTaskStore {
 readonly briefs:TeamBriefs;
 private db:DatabaseSync;
 private depth=0;
 constructor(dataDir:string){mkdirSync(dataDir,{recursive:true,mode:0o700});const file=join(dataDir,'muster-project-tasks.sqlite');this.db=new DatabaseSync(file);chmodSync(file,0o600);this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;');this.db.exec(SCHEMA);this.briefs=new TeamBriefs(this.db);const columns=this.db.prepare("SELECT name FROM pragma_table_info('tasks')").all() as {name:string}[];for(const [name,definition] of TASK_COLUMNS)if(!columns.some(c=>c.name===name))this.db.exec(`ALTER TABLE tasks ADD COLUMN ${name} ${definition}`);this.backfillSeq();
   this.db.exec(`CREATE INDEX IF NOT EXISTS task_ready_priority ON tasks(project_id,status,owner_kind,priority,created_at,id);
     CREATE INDEX IF NOT EXISTS active_lease_by_project ON leases(project_id,expires_at,task_id);
     CREATE INDEX IF NOT EXISTS worker_pending_receipts ON worker_delivery(chat_id,request_id) WHERE run_id IS NULL AND phase!='waiting';`);
 }
 /** Stable per-project task numbers (the N in a key like OSS-3). Tasks created before numbers existed get theirs once, in creation order, after any numbered ones. */
 private backfillSeq(){const missing=this.db.prepare('SELECT id,project_id FROM tasks WHERE seq IS NULL ORDER BY project_id,created_at,id').all() as {id:string;project_id:string}[];if(!missing.length)return;this.tx(()=>{const next=new Map<string,number>();for(const r of missing){let n=next.get(r.project_id);if(n===undefined)n=Number((this.db.prepare('SELECT COALESCE(MAX(seq),0) AS n FROM tasks WHERE project_id=?').get(r.project_id) as {n:number}).n);n++;next.set(r.project_id,n);this.db.prepare('UPDATE tasks SET seq=? WHERE id=?').run(n,r.id)}})}
 /** Re-entrant: nested calls join the outer transaction, so multi-step writes (coordinator batches) commit or roll back together. */
 tx<T>(fn:()=>T):T{if(this.depth)return fn();this.db.exec('BEGIN IMMEDIATE');this.depth++;try{const v=fn();this.db.exec('COMMIT');return v}catch(e){this.db.exec('ROLLBACK');throw e}finally{this.depth--}}
 private lastActivityAt='';
 // Strictly increasing timestamps: two events in the same millisecond still list in the order they happened
 // (created_at breaks ties before the random id in every activity query and cursor).
 private activityTime():string{let at=now();if(at<=this.lastActivityAt)at=new Date(Date.parse(this.lastActivityAt)+1).toISOString();this.lastActivityAt=at;return at;}
 private log(projectId:string,actor:string,kind:string,summary:string,refId:string|null){this.db.prepare('INSERT INTO activity VALUES(?,?,?,?,?,?,?)').run(randomUUID(),projectId,actor,kind,summary.slice(0,1024),refId,this.activityTime())}
 private attemptsFor(taskId:string):TaskAttempt[]{return (this.db.prepare('SELECT * FROM attempts WHERE task_id=? ORDER BY started_at DESC,id DESC LIMIT ?').all(taskId,MAX_ATTEMPTS) as Record<string,unknown>[]).map(attempt)}
 private task(r:Record<string,unknown>,attempts?:TaskAttempt[]):ProjectTask{const state=stateOf(r.status),priority=Number(r.priority??2);return {id:String(r.id),projectId:String(r.project_id),title:String(r.title),status:LEGACY_STATUS[state],state,dependencies:parse(r.dependencies),acceptance:String(r.acceptance),evidence:parse(r.evidence),...(typeof r.run_chat_id==='string'?{runChatId:r.run_chat_id}:{}),...(typeof r.run_request_id==='string'?{runRequestId:r.run_request_id}:{}),...(typeof r.run_error==='string'?{runError:r.run_error}:{}),revision:Number(r.revision),createdAt:String(r.created_at),updatedAt:String(r.updated_at),owner:{kind:r.owner_kind==='user'?'user':'agent',id:String(r.owner_id??'agent')},priority:(priority>=0&&priority<=3?priority:2) as TaskPriority,artifacts:parse(r.artifacts),attempts:attempts??this.attemptsFor(String(r.id)),verification:parseVerification(r.verification),permissionMode:MODES.includes(r.permission_mode as ChatPermissionMode)?r.permission_mode as ChatPermissionMode:null,budgetMinutes:typeof r.budget_minutes==='number'||typeof r.budget_minutes==='bigint'?Number(r.budget_minutes):null,blockedBy:typeof r.blocked_by==='string'?r.blocked_by:null,parentId:typeof r.parent_id==='string'?r.parent_id:null,seq:r.seq==null?null:Number(r.seq)}}
 private write(t:ProjectTask,patch:Record<string,string|number|null>):void{const cols=Object.keys(patch);this.db.prepare(`UPDATE tasks SET ${cols.map(c=>`${c}=?`).join(',')},revision=revision+1,updated_at=? WHERE id=?`).run(...cols.map(c=>patch[c]!),now(),t.id)}
 getTask(id:string):ProjectTask|undefined{const r=this.db.prepare('SELECT * FROM tasks WHERE id=?').get(id) as Record<string,unknown>|undefined;return r?this.task(r):undefined}
 private fresh(id:string):ProjectTask{return this.getTask(id)!}
 getDecision(id:string):ProjectDecision|undefined{const r=this.db.prepare('SELECT * FROM decisions WHERE id=?').get(id) as Record<string,unknown>|undefined;return r?decision(r):undefined}
 assertTaskProject(projectId:string,id:string):ProjectTask{const t=this.getTask(id);if(!t)throw Error('Task not found.');if(t.projectId!==projectId)throw Error('Task belongs to a different project.');return t}
 assertDecisionProject(projectId:string,id:string):ProjectDecision{const d=this.getDecision(id);if(!d)throw Error('Decision not found.');if(d.projectId!==projectId)throw Error('Decision belongs to a different project.');return d}
 listTasks(projectId:string):BoundedList<ProjectTask>{const rows=this.db.prepare('SELECT * FROM tasks WHERE project_id=? ORDER BY created_at,id LIMIT ?').all(projectId,MAX_TASK_ROWS+1) as Record<string,unknown>[];const byTask=new Map<string,TaskAttempt[]>();for(const r of this.db.prepare('SELECT * FROM (SELECT *,ROW_NUMBER() OVER (PARTITION BY task_id ORDER BY started_at DESC,id DESC) AS n FROM attempts WHERE project_id=?) WHERE n<=?').all(projectId,MAX_ATTEMPTS) as Record<string,unknown>[]){const list=byTask.get(String(r.task_id))??[];list.push(attempt(r));byTask.set(String(r.task_id),list)}return bounded(rows.map(r=>this.task(r,byTask.get(String(r.id))??[])),MAX_TASK_ROWS)}
 listRunningTasks():ProjectTask[]{return (this.db.prepare("SELECT * FROM tasks WHERE status IN ('running','needs-input') ORDER BY updated_at LIMIT 1000").all() as Record<string,unknown>[]).map(r=>this.task(r))}
 /** Task whose current run lives in this chat, if any. */
 taskForChat(chatId:string):ProjectTask|undefined{const r=this.db.prepare("SELECT * FROM tasks WHERE run_chat_id=? AND status IN ('running','needs-input') LIMIT 1").get(chatId) as Record<string,unknown>|undefined;return r?this.task(r):undefined}
 /** Latest task linked to this chat, whatever its state. */
 taskByRunChat(chatId:string):ProjectTask|undefined{const r=this.db.prepare('SELECT * FROM tasks WHERE run_chat_id=? ORDER BY updated_at DESC LIMIT 1').get(chatId) as Record<string,unknown>|undefined;return r?this.task(r):undefined}
 /** Projects whose scheduler is on and not paused. */
 // A plan authorizes the reviewed revision once. Reopening or reassigning cannot restart a job.
 queued(projectId:string){
   const rows=this.db.prepare("SELECT t.id FROM team_queue q JOIN tasks t ON t.id=q.task_id AND t.revision=q.revision WHERE q.project_id=? AND t.status='todo'").all(projectId);
   return new Set(rows.map(r=>String(r.id)));
 }
 groupMessage(projectId:string,chatId:string,requestId:string,text:string,agents:{id:string;name:string}[],automatic=false,allowEdits=false){
   return this.tx(()=>{
     // Only collapse spacing in simple prose. Quoted values, code and multi-line
     // instructions are byte-sensitive. Keep original recipient ordering for replay.
     const plain=/^[a-zA-Z .,!?]+$/.test(text);
     const content=plain?text.trim().replace(/ +/g,' '):text;
     // Preserve old read-only request IDs. Signed-in user intent follows the
     // assignment family, never a string inside an agent's reply.
     const fingerprint=(allowEdits?'work:':'')+createHash('sha256').update(JSON.stringify([content,automatic?null:agents.map(a=>a.id)])).digest('hex');
     const alias=this.db.prepare('SELECT fingerprint,tasks FROM group_aliases WHERE project_id=? AND chat_id=? AND request_id=?').get(projectId,chatId,requestId);
     if(alias){if(alias.fingerprint!==fingerprint)throw Error('Message already sent with different recipients or text.');return {tasks:JSON.parse(String(alias.tasks)) as string[],fresh:false};}
     const prior=this.db.prepare('SELECT task_id,fingerprint FROM group_assignments g WHERE project_id=? AND chat_id=? AND request_id=? AND NOT EXISTS (SELECT 1 FROM group_steps s WHERE s.task_id=g.task_id AND s.parent_id IS NOT NULL) ORDER BY rowid').all(projectId,chatId,requestId);
     if(prior.length){
       if(prior[0]!.fingerprint!==fingerprint)throw Error('Message already sent with different recipients or text.');
       return {tasks:prior.map(r=>String(r.task_id)),fresh:false};
     }
     // The same agents, chat and text while that work is still pending is the same work: no second paid turn.
     const pending=this.db.prepare('SELECT g.task_id FROM group_assignments g JOIN group_steps s ON s.task_id=g.task_id WHERE g.project_id=? AND g.chat_id=? AND g.fingerprint=? AND g.request_id<>? AND s.parent_id IS NULL AND s.summary_for IS NULL AND s.outcome IS NULL ORDER BY g.rowid').all(projectId,chatId,fingerprint,requestId);
     if(pending.length){
       const ids=pending.map(r=>String(r.task_id));
       this.db.prepare('INSERT INTO group_aliases VALUES(?,?,?,?,?)').run(projectId,chatId,requestId,fingerprint,JSON.stringify(ids));
       return {tasks:ids,fresh:false};
     }
     const tasks=agents.map(agent=>{
       const task=this.insertTask({projectId,title:agent.name.slice(0,80)+' · '+text.slice(0,360),
         acceptance:'Reply as '+agent.name+' to this project group message. Give your own findings with evidence. Do not speak for other agents.\n'+text,
         dependencies:[],owner:{kind:'agent',id:agent.id},permissionMode:allowEdits?'workspace':'read-only'},'user',MAX_GROUP_MESSAGE+500);
       this.db.prepare('INSERT INTO group_assignments(project_id,chat_id,request_id,task_id,member_id,name,fingerprint) VALUES(?,?,?,?,?,?,?)').run(projectId,chatId,requestId,task.id,agent.id,agent.name,fingerprint);
       this.db.prepare('INSERT INTO group_steps(task_id,project_id) VALUES(?,?)').run(task.id,projectId);
       this.db.prepare('INSERT INTO team_queue VALUES(?,?,?)').run(projectId,task.id,task.revision);
       return task.id;
     });
     return {tasks,fresh:true};
   });
 }
 pendingGroupReplies(){
   const rows=this.db.prepare(`SELECT t.id FROM group_assignments g JOIN tasks t
     ON t.id=g.task_id AND t.project_id=g.project_id
     WHERE g.delivered=0 AND t.run_chat_id IS NOT NULL AND t.status NOT IN ('todo','running')`).all();
   return rows.map(row=>this.fresh(String(row.id)));
 }
 groupRecipient(task:ProjectTask){
   const r=this.db.prepare('SELECT chat_id,member_id,name,request_id,fingerprint FROM group_assignments WHERE task_id=? AND project_id=? AND delivered=0').get(task.id,task.projectId);
   if(r&&task.owner.kind==='agent'&&r.member_id===task.owner.id)return {chatId:String(r.chat_id),memberId:String(r.member_id),name:String(r.name),requestId:String(r.request_id),
     ...(String(r.fingerprint).startsWith('work:')?{allowEdits:true}:{})};
 }
 groupStage(taskId:string){return this.db.prepare('SELECT stage FROM group_steps WHERE task_id=?').get(taskId)?.stage;}
 groupPrompt(task:ProjectTask,members:ProjectMember[],policy:Capabilities){return groupPrompt(this.db,task,members,policy);}
 settleGroup(task:ProjectTask,target:NonNullable<ReturnType<ProjectTaskStore['groupRecipient']>>,answer:string,members:ProjectMember[],failed:boolean,policy:Capabilities){
   return this.tx(()=>settleGroup(this.db,this,task,target,answer,members,failed,policy));
 }
 markDelivered(taskId:string){this.db.prepare('UPDATE group_assignments SET delivered=1 WHERE task_id=?').run(taskId);}
 /** F05 c: a team message or plan with this request id was already made (a repeat creates nothing new). */
 teamRequestKnown(projectId:string,requestId:string):boolean{
   return Boolean(this.db.prepare('SELECT 1 FROM group_assignments WHERE project_id=? AND request_id=? UNION ALL SELECT 1 FROM group_aliases WHERE project_id=? AND request_id=? UNION ALL SELECT 1 FROM team_plans WHERE project_id=? AND request_id=? LIMIT 1').get(projectId,requestId,projectId,requestId,projectId,requestId));
 }
 launchPlan(projectId:string,requestId:string,title:string,leadId:string,assignments:{memberId:string;title:string}[]){
   return this.tx(()=>{
     const fingerprint=createHash('sha256').update(JSON.stringify([title,leadId,assignments])).digest('hex');
     const prior=this.db.prepare('SELECT fingerprint,result FROM team_plans WHERE project_id=? AND request_id=?').get(projectId,requestId);
     if(prior){
       if(prior.fingerprint!==fingerprint)throw Error('This request was already used for another plan.');
       return JSON.parse(String(prior.result)) as {parent:string;children:string[]};
     }
     const make=(title:string,memberId:string,acceptance:string,parentId?:string)=>this.createTask({
       projectId,title,acceptance,dependencies:[],owner:{kind:'agent',id:memberId},permissionMode:'read-only',parentId
     });
     const root=make(title,leadId,'Combine the verified findings into one answer. Cite the evidence, flag disagreements and list unresolved questions.');
     const children=assignments.map(a=>make(a.title,a.memberId,'Project deliverable: '+title+'. Return your findings with evidence and identify any gaps.',root.id));
     const result={parent:root.id,children:children.map(t=>t.id)};
     const lead=this.editTask({projectId,id:root.id,revision:root.revision,patch:{dependencies:result.children}});
     const queue=this.db.prepare('INSERT INTO team_queue VALUES(?,?,?)');
     for(const t of [lead,...children]) queue.run(projectId,t.id,t.revision);
     this.db.prepare('INSERT INTO team_plans VALUES(?,?,?,?)').run(projectId,requestId,fingerprint,JSON.stringify(result));
     return result;
   });
 }
 autoProjects():string[]{return (this.db.prepare('SELECT project_id FROM schedules WHERE auto_dispatch=1 AND paused=0 UNION SELECT q.project_id FROM team_queue q JOIN tasks t ON t.id=q.task_id AND t.revision=q.revision').all() as {project_id:string}[]).map(r=>r.project_id)}
 recoverUnlinkedRuns():ProjectTask[]{return this.tx(()=>{const rows=this.db.prepare("SELECT * FROM tasks WHERE status IN ('running','needs-input') AND run_request_id IS NOT NULL AND run_chat_id IS NULL LIMIT 1000").all() as Record<string,unknown>[];return rows.map(row=>{const t=this.task(row),reason='The app stopped before this task could be linked to its agent chat. Review the Project activity, then reopen the task before starting again.';this.write(t,{status:'blocked',run_error:reason});this.log(t.projectId,'system','task.run-recovered',reason,t.id);return this.fresh(t.id)})})}
 listDecisions(projectId:string):BoundedList<ProjectDecision>{const rows=this.db.prepare('SELECT * FROM decisions WHERE project_id=? ORDER BY created_at,id LIMIT ?').all(projectId,MAX_ROWS+1) as Record<string,unknown>[];return bounded(rows.map(decision),MAX_ROWS)}
 /** PRJ-11: filtered, keyset-paged activity. Categories use ACTIVITY_CATEGORY_SQL, the SQL twin of activityCategory(). */
 /** The earliest record of any kind written for a project: immutable, so what a project's history began with never changes. */
 firstActivity(projectId:string):{kind:string;at:string}|null{const r=this.db.prepare('SELECT kind,created_at FROM activity WHERE project_id=? ORDER BY created_at,rowid LIMIT 1').get(projectId) as {kind:string;created_at:string}|undefined;return r?{kind:r.kind,at:r.created_at}:null}
 queryActivity(projectId:string,q:{categories?:string[];actors?:string[];since?:string|null;before?:{createdAt:string;id:string}|null;limit?:number}):BoundedList<ProjectActivity>&{actors:string[]}{const cap=Math.max(1,Math.min(200,Math.floor(q.limit??100)));const where=['project_id=?'],args:(string|number)[]=[projectId];if(q.categories?.length){where.push(`(${ACTIVITY_CATEGORY_SQL}) IN (${q.categories.map(()=>'?').join(',')})`);args.push(...q.categories)}if(q.actors?.length){where.push(`actor IN (${q.actors.map(()=>'?').join(',')})`);args.push(...q.actors)}if(q.since){where.push('created_at>=?');args.push(q.since)}if(q.before){where.push('(created_at<? OR (created_at=? AND id<?))');args.push(q.before.createdAt,q.before.createdAt,q.before.id)}const rows=this.db.prepare(`SELECT * FROM activity WHERE ${where.join(' AND ')} ORDER BY created_at DESC,id DESC LIMIT ?`).all(...args,cap+1) as Record<string,unknown>[];const actors=(this.db.prepare('SELECT DISTINCT actor FROM activity WHERE project_id=? ORDER BY actor').all(projectId) as {actor:string}[]).map(r=>r.actor);return {...bounded(rows.map(activity),cap),actors}}
 /** Dashboard aggregates across every active (not archived) project, computed in SQL: tasks by state now, tasks by the
  *  local day they last changed and their state, task runs by day and outcome, and the newest activity. */
 stats(i:{since:string;tzModifier:string;activityLimit:number;projectId?:string}):{states:Record<string,number>;byDay:{day:string;state:string;count:number}[];runsByDay:{day:string;status:string;count:number}[];activity:ProjectActivity[]}{
  const scoped=i.projectId?' AND project_id=?':'',only=i.projectId?[i.projectId]:[];
  const live=`project_id NOT IN (SELECT project_id FROM suspended_projects)${scoped}`;
  const states=Object.fromEntries((this.db.prepare(`SELECT status,COUNT(*) AS n FROM tasks WHERE ${live} GROUP BY status`).all(...only) as {status:string;n:number}[]).map(r=>[r.status,Number(r.n)]));
  const byDay=(this.db.prepare(`SELECT date(updated_at,?) AS day,status,COUNT(*) AS n FROM tasks WHERE ${live} AND updated_at>=? GROUP BY day,status ORDER BY day`).all(i.tzModifier,...only,i.since) as {day:string;status:string;n:number}[]).map(r=>({day:r.day,state:r.status,count:Number(r.n)}));
  const runsByDay=(this.db.prepare(`SELECT date(started_at,?) AS day,status,COUNT(*) AS n FROM attempts WHERE ${live} AND started_at>=? GROUP BY day,status ORDER BY day`).all(i.tzModifier,...only,i.since) as {day:string;status:string;n:number}[]).map(r=>({day:r.day,status:r.status,count:Number(r.n)}));
  const activityRows=this.db.prepare(`SELECT * FROM activity WHERE ${live} ORDER BY created_at DESC,id DESC LIMIT ?`).all(...only,Math.max(1,Math.min(50,i.activityLimit))) as Record<string,unknown>[];
  return {states,byDay,runsByDay,activity:activityRows.map(activity)};
 }
 /** A task's own thread (user notes and agent comments), newest first: the newest `limit` rows and how many exist. */
 threadFor(projectId:string,taskId:string,limit:number):{items:ProjectActivity[];total:number}{const kinds="kind IN ('task.note','task.agent-comment')";const items=(this.db.prepare(`SELECT * FROM activity WHERE project_id=? AND ref_id=? AND ${kinds} ORDER BY created_at DESC,id DESC LIMIT ?`).all(projectId,taskId,Math.max(0,Math.floor(limit))) as Record<string,unknown>[]).map(activity);const total=Number((this.db.prepare(`SELECT COUNT(*) AS n FROM activity WHERE project_id=? AND ref_id=? AND ${kinds}`).get(projectId,taskId) as {n:number}).n);return {items,total}}
 listActivity(projectId:string,limit=100):BoundedList<ProjectActivity>{const cap=Math.max(1,Math.min(200,Math.floor(limit)));const rows=this.db.prepare('SELECT * FROM activity WHERE project_id=? ORDER BY created_at DESC,id DESC LIMIT ?').all(projectId,cap+1) as Record<string,unknown>[];return bounded(rows.map(activity),cap)}
 private validateDeps(projectId:string,taskId:string|null,deps:string[]){if(deps.length>MAX_DEPS)throw Error('Too many dependencies (max 50).');const seen=new Set<string>();for(const depId of deps){if(seen.has(depId))throw Error('Duplicate dependency.');seen.add(depId);if(depId===taskId)throw Error('A task cannot depend on itself.');const dep=this.getTask(depId);if(!dep)throw Error(`Dependency not found: ${depId}`);if(dep.projectId!==projectId)throw Error('Dependencies must belong to this project.')}if(taskId){const visited=new Set<string>(),queue=[...deps];while(queue.length){const id=queue.pop()!;if(id===taskId)throw Error('Dependency would create a cycle.');if(visited.has(id))continue;visited.add(id);const t=this.getTask(id);if(t){if(t.projectId!==projectId)throw Error('Dependency graph crosses project boundary.');queue.push(...t.dependencies)}}}}
 private validateFields(e:TaskEdit){if(e.title!==undefined&&(!e.title.trim()||e.title.length>500))throw Error('Task title required (max 500 characters).');if(e.acceptance!==undefined&&e.acceptance.length>4000)throw Error('Acceptance criteria exceed 4,000 characters.');if(e.priority!==undefined&&![0,1,2,3].includes(e.priority))throw Error('Invalid priority.');if(e.owner!==undefined&&((e.owner.kind!=='user'&&e.owner.kind!=='agent')||!e.owner.id||e.owner.id.length>128))throw Error('Invalid owner.');if(e.artifacts!==undefined&&(e.artifacts.length>MAX_ARTIFACTS||e.artifacts.some(a=>!a.trim()||a.length>1000)))throw Error('Artifacts: up to 50 references of 1,000 characters.');if(e.permissionMode!=null&&!MODES.includes(e.permissionMode))throw Error('Invalid permission mode.');if(e.budgetMinutes!=null&&(!Number.isSafeInteger(e.budgetMinutes)||e.budgetMinutes<1||e.budgetMinutes>1440))throw Error('Run budget must be 1–1,440 minutes.')}
 /** The next task number: one past the highest ever handed out in this project, so a deleted task's number is never reused. */
 private nextSeq(projectId:string):number{const used=Number((this.db.prepare('SELECT COALESCE(MAX(seq),0) AS n FROM tasks WHERE project_id=?').get(projectId) as {n:number}).n),last=Number((this.db.prepare('SELECT last FROM task_seq WHERE project_id=?').get(projectId) as {last:number}|undefined)?.last??0),n=Math.max(used,last)+1;this.db.prepare('INSERT INTO task_seq(project_id,last) VALUES(?,?) ON CONFLICT(project_id) DO UPDATE SET last=excluded.last').run(projectId,n);return n}
 /** A parent is another task in the same project, never the task itself or one of its own subtasks. */
 private validateParent(projectId:string,taskId:string,parentId:string){if(parentId===taskId)throw Error('A task cannot be its own parent.');let at:string|null=parentId;const seen=new Set<string>();while(at){if(seen.has(at))break;seen.add(at);const r=this.db.prepare('SELECT project_id,parent_id FROM tasks WHERE id=?').get(at) as {project_id:string;parent_id:string|null}|undefined;if(!r)throw Error('Parent task not found.');if(r.project_id!==projectId)throw Error('The parent task belongs to a different project.');if(r.parent_id===taskId)throw Error('That would make a task a subtask of its own subtask.');at=r.parent_id}}
 /** Persist the suggestion key in the same transaction as its task, so retries recover committed tasks. */
 createSuggestedTask(clientKey:string,input:Parameters<ProjectTaskStore['createTask']>[0]):ProjectTask{
  return this.tx(()=>{
   const existing=this.db.prepare('SELECT task_id FROM suggestion_task_keys WHERE project_id=? AND client_key=?').get(input.projectId,clientKey) as {task_id:string}|undefined;
   if(existing){const task=this.getTask(existing.task_id);if(task)return task;
    // Deleted since: an explicit retry creates the item again instead of failing every retry.
    this.db.prepare('DELETE FROM suggestion_task_keys WHERE project_id=? AND client_key=?').run(input.projectId,clientKey);}
   const task=this.createTask(input,'user');
   this.db.prepare('INSERT INTO suggestion_task_keys(project_id,client_key,task_id) VALUES(?,?,?)').run(input.projectId,clientKey,task.id);
   return task;
  });
 }
 createTask(i:NewTask,actor:Actor='user'):ProjectTask{
   return this.insertTask(i,actor,4000);
 }
 private insertTask(i:NewTask,actor:Actor,acceptanceLimit:number):ProjectTask{const title=i.title.trim();if(!title)throw Error('Task title required.');if(title.length>500||i.acceptance.length>acceptanceLimit)throw Error('Task fields are invalid or exceed their limits.');this.validateFields({...(i.owner?{owner:i.owner}:{}),...(i.priority!==undefined?{priority:i.priority}:{}),...(i.permissionMode!==undefined?{permissionMode:i.permissionMode}:{}),...(i.budgetMinutes!==undefined?{budgetMinutes:i.budgetMinutes}:{})});const deps=[...new Set(i.dependencies)],taskId=randomUUID(),owner=i.owner??{kind:'agent',id:'agent'};return this.tx(()=>{this.validateDeps(i.projectId,taskId,deps);if(i.parentId)this.validateParent(i.projectId,taskId,i.parentId);const ts=now(),seq=this.nextSeq(i.projectId);this.db.prepare('INSERT INTO tasks(id,project_id,title,status,dependencies,acceptance,evidence,revision,created_at,updated_at,owner_kind,owner_id,priority,artifacts,permission_mode,budget_minutes,parent_id,seq) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(taskId,i.projectId,title,'todo',JSON.stringify(deps),i.acceptance,'[]',0,ts,ts,owner.kind,owner.id,i.priority??2,'[]',i.permissionMode??null,i.budgetMinutes??null,i.parentId??null,seq);this.log(i.projectId,actor,'task.create',`Created task: ${title}`,taskId);return this.fresh(taskId)})}
 /** Edits fields and dependencies. A dependency change is re-validated for cycles and project boundaries. */
 editTask(i:{projectId:string;id:string;revision:number;patch:TaskEdit},actor:Actor='user'):ProjectTask{this.validateFields(i.patch);return this.tx(()=>{const t=this.assertTaskProject(i.projectId,i.id);if(t.revision!==i.revision)throw Error(STALE);const p=i.patch,set:Record<string,string|number|null>={},changes:string[]=[];
  if(p.title!==undefined&&p.title.trim()!==t.title){set.title=p.title.trim();changes.push('title')}
  if(p.acceptance!==undefined&&p.acceptance!==t.acceptance){set.acceptance=p.acceptance;changes.push('acceptance')}
  if(p.priority!==undefined&&p.priority!==t.priority){set.priority=p.priority;changes.push('priority')}
  if(p.owner&&(p.owner.kind!==t.owner.kind||p.owner.id!==t.owner.id)){set.owner_kind=p.owner.kind;set.owner_id=p.owner.id;changes.push('owner')}
  if(p.artifacts!==undefined){const a=[...new Set(p.artifacts.map(s=>s.trim()))];if(JSON.stringify(a)!==JSON.stringify(t.artifacts)){set.artifacts=JSON.stringify(a);changes.push('artifacts')}}
  if(p.permissionMode!==undefined&&p.permissionMode!==t.permissionMode){set.permission_mode=p.permissionMode;changes.push('access')}
  if(p.budgetMinutes!==undefined&&p.budgetMinutes!==t.budgetMinutes){set.budget_minutes=p.budgetMinutes;changes.push('run budget')}
  if(p.parentId!==undefined&&(p.parentId??null)!==(t.parentId??null)){if(p.parentId)this.validateParent(i.projectId,t.id,p.parentId);set.parent_id=p.parentId??null;changes.push('parent')}
  if(p.dependencies!==undefined){const deps=[...new Set(p.dependencies)];if(JSON.stringify(deps)!==JSON.stringify(t.dependencies)){this.validateDeps(i.projectId,t.id,deps);set.dependencies=JSON.stringify(deps);changes.push('dependencies');if(t.blockedBy&&!deps.includes(t.blockedBy)&&t.state==='blocked'){set.status='todo';set.blocked_by=null;set.run_error=null}}}
  if(!changes.length)return t;this.write(t,set);this.log(i.projectId,actor,'task.edit',`Edited "${String(set.title??t.title)}": ${changes.join(', ')}`,t.id);return this.fresh(t.id)})}
 deleteTask(i:{projectId:string;id:string;revision:number},actor:Actor='user'):void{this.tx(()=>{const t=this.assertTaskProject(i.projectId,i.id);if(t.revision!==i.revision)throw Error(STALE);if(t.state==='running'||t.state==='needs-input')throw Error('Stop the agent run before deleting this task.');const dependent=(this.db.prepare('SELECT title,dependencies FROM tasks WHERE project_id=?').all(i.projectId) as {title:string;dependencies:string}[]).find(r=>parse(r.dependencies).includes(t.id));if(dependent)throw Error(`"${dependent.title}" depends on this task. Remove that dependency first.`);this.db.prepare('DELETE FROM tasks WHERE id=?').run(t.id);this.db.prepare('UPDATE tasks SET parent_id=NULL WHERE parent_id=?').run(t.id);this.db.prepare('DELETE FROM suggestion_task_keys WHERE project_id=? AND task_id=?').run(i.projectId,t.id);this.db.prepare('DELETE FROM attempts WHERE task_id=?').run(t.id);this.db.prepare('DELETE FROM leases WHERE task_id=?').run(t.id);this.db.prepare('DELETE FROM dispatch_receipts WHERE task_id=?').run(t.id);this.log(i.projectId,actor,'task.delete',`Deleted task: ${t.title}`,null)})}
 assertCanStartTask(i:{projectId:string;id:string;revision:number}):ProjectTask{
   const t=this.assertTaskProject(i.projectId,i.id);
   if(this.isSuspended(i.projectId))throw Error('This Project is archived. Restore it before starting tasks.');
   if(t.state==='running'||t.state==='needs-input')throw Error('This task already has an active run. Open its linked chat.');
   if(t.revision!==i.revision)throw Error(STALE);
   if(t.state==='blocked'&&this.db.prepare("SELECT 1 FROM worker_delivery WHERE task_id=? AND phase='dead' AND chat_id=?").get(t.id,t.runChatId??''))
     throw Error('Review the linked chat for partial work, then reopen the ticket before starting again.');
   if(t.state!=='backlog'&&t.state!=='todo'&&t.state!=='blocked'&&t.state!=='failed')throw Error('Reopen this task before starting another run.');
   for(const depId of t.dependencies){const dep=this.assertTaskProject(i.projectId,depId);if(dep.state!=='verified')throw Error(`Dependency "${dep.title}" is not yet verified.`)}
   return t;
 }
 workerId(t:ProjectTask){
   const row=this.db.prepare("SELECT request_id,due FROM worker_delivery WHERE task_id=? AND revision=? AND phase='waiting'").get(t.id,t.revision);
   if(row&&Number(row.due)>Date.now())throw Error('Waiting to retry this ticket.');
   return row?String(row.request_id):workerRequest(t.projectId,t.id,t.revision);
 }
 /** The board is paged. Admission must see the entire project, including a late urgent ticket.
  * Consume the priority index lazily so idle slots only hydrate eligible candidates. */
 private occupied(projectId:string, at:number, except=''):number {
   const row=this.db.prepare(`SELECT COUNT(*) AS n FROM (
     SELECT id FROM tasks WHERE project_id=? AND status IN ('running','needs-input') AND id<>?
     UNION
     SELECT task_id FROM leases WHERE project_id=? AND expires_at>? AND task_id<>?
   )`).get(projectId,except,projectId,at,except);
   return Number(row!.n);
 }
 readyForDispatch(projectId:string,at:number,limit:number,automatic:boolean,held?:(task:ProjectTask)=>boolean,heldOwners:string[]=[]):ProjectTask[]{
   const slots=limit-this.occupied(projectId,at);
   if(slots<=0)return [];
   const ready:ProjectTask[]=[];
   const source=automatic?'tasks t':`team_queue q JOIN tasks t ON t.id=q.task_id AND q.project_id=t.project_id AND q.revision=t.revision`;
   const rows=this.db.prepare(`SELECT t.* FROM ${source}
     WHERE t.project_id=? AND t.status='todo' AND t.owner_kind='agent'
       AND NOT (t.owner_kind='agent' AND t.owner_id IN (SELECT value FROM json_each(?)))
       AND NOT EXISTS(SELECT 1 FROM leases WHERE task_id=t.id AND expires_at>?)
       AND NOT EXISTS(SELECT 1 FROM dispatch_receipts WHERE task_id=t.id AND revision=t.revision)
       AND NOT EXISTS(SELECT 1 FROM worker_delivery WHERE task_id=t.id AND phase='waiting' AND revision=t.revision AND due>?)
       AND json_valid(t.dependencies) AND json_type(t.dependencies)='array'
       AND NOT EXISTS(SELECT 1 FROM json_each(t.dependencies) dep WHERE NOT EXISTS
         (SELECT 1 FROM tasks d WHERE d.id=dep.value AND d.project_id=t.project_id AND d.status='verified'))
     ORDER BY t.priority,t.created_at,t.id`).iterate(projectId,JSON.stringify(heldOwners),at,at);
   for(const row of rows){
     const candidate=this.task(row);
     if(held?.(candidate))continue;
     ready.push(candidate);
     if(ready.length===slots)break;
   }
   return ready;
 }
 waiting(projectId:string,at:number){
   return new Map(this.db.prepare("SELECT task_id,revision FROM worker_delivery WHERE project_id=? AND phase='waiting' AND due>?").all(projectId,at).map(r=>[String(r.task_id),Number(r.revision)]));
 }
 checkLease(taskId:string,claim:{holder:string;now():number;alive?():boolean}){
   const l=this.db.prepare('SELECT holder,expires_at FROM leases WHERE task_id=?').get(taskId);
   if(claim.alive?.()===false||!l||l.holder!==claim.holder||Number(l.expires_at)<=claim.now())throw Error('Another dispatcher took over this task start.');
 }
 startTask(i:{projectId:string;id:string;revision:number;requestId:string;chatId:string;worker?:boolean},actor:Actor='user',claim?:{holder:string;now():number;alive?():boolean}):ProjectTask{return this.tx(()=>{
   const t=this.assertTaskProject(i.projectId,i.id);
   if(t.runRequestId===i.requestId&&t.runChatId)return t;
   if(claim)this.checkLease(t.id,claim);
   this.assertCanStartTask(i);
   if(i.worker){
     if(this.workerId(t)!==i.requestId)throw Error(STALE);
     this.db.prepare(`INSERT INTO worker_delivery VALUES(?,?,?,?,?,'sending',1,NULL,NULL)
       ON CONFLICT(task_id) DO UPDATE SET revision=excluded.revision,chat_id=excluded.chat_id,
       attempts=CASE WHEN request_id=excluded.request_id THEN attempts+1 ELSE 1 END,
       request_id=excluded.request_id,phase='sending',due=NULL,run_id=NULL`).run(t.id,t.projectId,t.revision,i.requestId,i.chatId);
   }
   this.write(t,{status:'running',run_chat_id:i.chatId,run_request_id:i.requestId,run_error:null,blocked_by:null});
   this.log(i.projectId,actor,'task.run-started',`Preparing "${t.title}" in an agent chat`,i.chatId);
   return this.fresh(t.id);
 })}
 confirmWorker(chatId:string,requestId:string,runId:string){
   this.tx(()=>{
     const row=this.db.prepare('SELECT * FROM worker_delivery WHERE chat_id=? AND request_id=? AND run_id IS NULL').get(chatId,requestId);
     if(!row||!runId)return;
     this.writeReceipt(String(row.project_id),String(row.task_id),Number(row.revision),Date.now());
     this.db.prepare("UPDATE worker_delivery SET run_id=?,phase=CASE WHEN phase='sending' THEN 'accepted' ELSE phase END WHERE task_id=?").run(runId,row.task_id!);
   });
 }
 reconcileWorkers(receipt:(id:string)=>{chatId:string;runId:string}|undefined){
   for(const r of this.db.prepare("SELECT chat_id,request_id FROM worker_delivery WHERE run_id IS NULL AND phase!='waiting'").all()){
     const id=String(r.request_id),found=receipt(id);
     if(found?.chatId===r.chat_id)this.confirmWorker(found.chatId,id,found.runId);
   }
 }
 refuseWorker(t:ProjectTask,chatId:string,requestId:string,error:unknown,canRetry:boolean){
   this.tx(()=>{
     const current=this.taskForChat(chatId);
     if(!current||current.id!==t.id||current.runRequestId!==requestId)return;
     const row=this.db.prepare("SELECT attempts FROM worker_delivery WHERE task_id=? AND chat_id=? AND phase='sending'").get(t.id,chatId);
     if(!row)return;
     const delay=canRetry&&current.revision===t.revision+1?retryDelay(error,Number(row.attempts)):null;
     if(delay!==null){
       const reason=`Temporary contention. Retrying in ${delay/1000} seconds.`;
       this.write(current,{status:'todo',run_chat_id:null,run_request_id:null,run_error:reason});
       this.db.prepare("UPDATE worker_delivery SET phase='waiting',due=?,revision=? WHERE task_id=?").run(Date.now()+delay,current.revision+1,t.id);
       this.db.prepare('UPDATE team_queue SET revision=? WHERE task_id=? AND revision=?').run(current.revision+1,t.id,t.revision);
       this.log(t.projectId,'scheduler','task.retry',reason,t.id);
       return;
     }
     this.failTaskStart({projectId:t.projectId,id:t.id,chatId,requestId,reason:'Worker stopped. Review the linked chat and check for partial work before reopening this ticket.'});
   });
 }
 failTaskStart(i:{projectId:string;id:string;requestId:string;chatId:string;reason:string}):ProjectTask|undefined{return this.tx(()=>{const t=this.assertTaskProject(i.projectId,i.id);if(t.runRequestId!==i.requestId||t.runChatId!==i.chatId||(t.state!=='running'&&t.state!=='needs-input'))return undefined;const reason=i.reason.slice(0,2000);this.write(t,{status:'blocked',run_error:reason});this.closeAttempts(i.chatId,'failed',reason);this.log(i.projectId,'system','task.run-failed',`Could not dispatch "${t.title}": ${reason}`,i.chatId);return this.fresh(t.id)})}
 /** A finished run: completed → implemented, failed → failed, interrupted → blocked. Verification stays a separate human step. */
 /** #1275 (I-7): `writes` is what the runtime recorded of the run's file changes. A run whose every write was refused saved
  *  nothing, so it is blocked, not implemented, whatever its final message claims. */
 settleRunForChat(chatId:string,status:'completed'|'failed'|'interrupted',error?:string,finalMessage?:string,writes?:{refusedAll:boolean;reason?:string}):ProjectTask|undefined{return this.tx(()=>{
   const t=this.taskForChat(chatId);if(!t)return;
   const asks=status==='completed'&&endsWithQuestion(finalMessage);
   const refused=status==='completed'&&!asks&&writes?.refusedAll===true;
   const next:TaskState=asks?'needs-input':refused?'blocked':status==='completed'?'implemented':status==='failed'?'failed':'blocked',reason=refused?`Every file change the agent tried was refused, so nothing was saved${writes?.reason?` (${writes.reason})`:''}. Give it the access it needs or change the task, then run it again.`.slice(0,2000):status==='completed'?null:(error||`Agent run ${status}. Open the linked chat to review or recover it.`).slice(0,2000);
   const patch:Record<string,string|null>={status:next,run_error:reason};
   if(next==='implemented'&&this.db.prepare("UPDATE worker_delivery SET phase='completed' WHERE task_id=? AND chat_id=?").run(t.id,chatId).changes){
     const entries=[...new Set([...t.evidence,`Chat: ${chatId}`])],json=JSON.stringify(entries);
     if(entries.length<=MAX_EVIDENCE&&json.length<=MAX_EVIDENCE_TOTAL)patch.evidence=json;
   }
   this.write(t,patch);this.closeAttempts(chatId,status,reason??undefined);
   this.log(t.projectId,'agent',`task.run-${next}`,`Agent work for "${t.title}" ${asks?'ended with a question; it is waiting for your answer':refused?'ended without saving anything: every file change it tried was refused':status==='completed'?'finished; review and verify it':status==='failed'?'failed':'stopped'}.`,chatId);
   return this.fresh(t.id);
 })}
 /** Continues a settled task in its own chat (empty-turn continuations, retries, comment follow-ups): running again, same chat and worktree. */
 resumeRun(i:{projectId:string;id:string;chatId:string;note:string},actor:Actor='scheduler'):ProjectTask{return this.tx(()=>{const t=this.assertTaskProject(i.projectId,i.id);if(t.runChatId!==i.chatId)throw Error('That chat is not this task\u2019s run.');if(t.state==='running'||t.state==='needs-input')return t;if(!['implemented','failed','blocked','review','todo'].includes(t.state))throw Error(`A ${t.state} task cannot continue.`);this.write(t,{status:'running',run_error:null,blocked_by:null});this.log(i.projectId,actor,'task.run-resumed',i.note.slice(0,900),i.chatId);return this.fresh(t.id)})}
 /** A pending approval or question in the task's live chat moves it to needs-input; answering it moves it back to running. */
 markNeedsInput(chatId:string,waiting:boolean):ProjectTask|undefined{return this.tx(()=>{const t=this.taskForChat(chatId);if(!t||(t.state==='needs-input')===waiting)return undefined;this.write(t,{status:waiting?'needs-input':'running'});if(waiting)this.log(t.projectId,'agent','task.needs-input',`"${t.title}" is waiting for your answer`,chatId);return this.fresh(t.id)})}
 /** Legacy five-state setter kept for the service command. */
 updateTaskStatus(i:{projectId:string;id:string;status:TaskStatus;evidence?:string[];revision:number}):ProjectTask{if(!['todo','running','blocked','implemented','verified'].includes(i.status))throw Error('Invalid task status.');if(i.status==='running')throw Error('Start this task in an agent chat; running status is set only by a real agent run.');if(i.status==='verified'){const notes=(i.evidence??[]).map(s=>s.trim()).filter(Boolean);if(!notes.length)throw Error('Verification requires at least one evidence entry.');if(notes.length>MAX_EVIDENCE||notes.some(s=>s.length>2000))throw Error('Evidence exceeds the limit of 50 entries (2,000 characters each).');return this.verifyTask({projectId:i.projectId,id:i.id,revision:i.revision,kind:'manual',notes:notes.join('\n'),evidence:notes})}return this.setState({projectId:i.projectId,id:i.id,revision:i.revision,state:i.status})}
 /** Manual transitions. Reopening a verified task re-blocks dependents that were waiting to start. */
 setState(i:{projectId:string;id:string;revision:number;state:TaskState;reason?:string},actor:Actor='user'):ProjectTask{if(!TASK_STATES.includes(i.state))throw Error('Invalid task status.');if(i.state==='running'||i.state==='needs-input')throw Error('Start this task in an agent chat; running status is set only by a real agent run.');if(i.state==='verified')throw Error('Record verification (tests, review or manual check) to mark a task verified.');const reason=i.reason?.trim().slice(0,2000);return this.tx(()=>{const t=this.assertTaskProject(i.projectId,i.id);if(t.revision!==i.revision)throw Error(STALE);if(t.state===i.state)return t;if((t.state==='running'||t.state==='needs-input')&&t.runChatId)this.closeAttempts(t.runChatId,i.state==='implemented'||i.state==='review'?'completed':'cancelled');this.write(t,{status:i.state,run_error:i.state==='blocked'||i.state==='failed'?reason||null:null,blocked_by:null,...(i.state==='todo'&&t.state==='verified'?{verification:null}:{})});this.log(i.projectId,actor,'task.status',`Task "${t.title}": ${t.state} → ${i.state}${reason?` (${reason})`:''}`,t.id);if(t.state==='verified')this.reblockDependents(t,actor);return this.fresh(t.id)})}
 private reblockDependents(dep:ProjectTask,actor:Actor){for(const row of this.db.prepare("SELECT * FROM tasks WHERE project_id=? AND status='todo'").all(dep.projectId) as Record<string,unknown>[]){const t=this.task(row);if(!t.dependencies.includes(dep.id))continue;this.write(t,{status:'blocked',blocked_by:dep.id,run_error:`Waiting on "${dep.title}", which was reopened.`});this.log(dep.projectId,actor,'task.reblocked',`"${t.title}" is blocked again: "${dep.title}" was reopened`,t.id)}}
 private unblockDependents(dep:ProjectTask){for(const row of this.db.prepare("SELECT * FROM tasks WHERE project_id=? AND status='blocked' AND blocked_by=?").all(dep.projectId,dep.id) as Record<string,unknown>[]){const t=this.task(row);this.write(t,{status:'todo',blocked_by:null,run_error:null});this.log(dep.projectId,'system','task.unblocked',`"${t.title}" can start again: "${dep.title}" is verified`,t.id)}}
 /** Structured verification. Implemented or review first; re-verifying a verified task refreshes a stale record. */
 verifyTask(i:{projectId:string;id:string;revision:number;kind:VerificationKind;notes:string;command?:string;reviewer?:string;commitSha?:string;folderId?:string;evidence?:string[]},actor:Actor='user'):ProjectTask{if(!['tests','review','manual'].includes(i.kind))throw Error('Invalid verification kind.');const notes=i.notes.trim();if(!notes)throw Error('Verification requires notes: what was checked and what it showed.');if(notes.length>4000||(i.command?.length??0)>1000||(i.reviewer?.length??0)>200)throw Error('Verification fields exceed their limits.');if(i.kind==='tests'&&!i.command?.trim())throw Error('Name the test command that passed.');if(i.kind==='review'&&!i.reviewer?.trim())throw Error('Name the reviewer.');assertConsistentEvidence(notes,i.kind==='tests');if(i.commitSha!==undefined&&!/^[0-9a-f]{7,64}$/.test(i.commitSha))throw Error('Invalid commit.');return this.tx(()=>{const t=this.assertTaskProject(i.projectId,i.id);if(t.revision!==i.revision)throw Error(STALE);if(t.state!=='implemented'&&t.state!=='review'&&t.state!=='verified')throw Error('Mark the task implemented (or send it to review) before verifying it.');const brief=this.briefs.forTask(t.id);if(brief?.checks&&brief.status!=='reviewed'&&brief.verdict!=='matched')throw Error('The current reply has not passed its brief checks. Review the result and rerun the assignment.');if(this.briefs.outdated(t.id,t.runChatId??null))throw Error('The brief changed. Review the earlier result in the team conversation before verifying.');const v:TaskVerification={kind:i.kind,notes,verifiedAt:now(),...(i.command?.trim()?{command:i.command.trim()}:{}),...(i.reviewer?.trim()?{reviewer:i.reviewer.trim()}:{}),...(i.commitSha?{commitSha:i.commitSha}:{}),...(i.folderId?{folderId:i.folderId}:{})};const line=i.evidence??[`${i.kind==='tests'?`Tests: ${v.command}`:i.kind==='review'?`Review by ${v.reviewer}`:'Manual check'} — ${notes}${v.commitSha?` @ ${v.commitSha.slice(0,7)}`:''}`.slice(0,2000)];const evidence=[...new Set([...t.evidence,...line])];if(evidence.length>MAX_EVIDENCE||JSON.stringify(evidence).length>MAX_EVIDENCE_TOTAL)throw Error('Evidence history is full. Remove older entries before adding more.');this.write(t,{status:'verified',evidence:JSON.stringify(evidence),verification:JSON.stringify(v),run_error:null});this.log(i.projectId,actor,'task.verified',`Verified "${t.title}" (${i.kind}${v.commitSha?` at ${v.commitSha.slice(0,7)}`:''})`,t.id);const next=this.fresh(t.id);this.unblockDependents(next);return next})}
 addEvidence(i:{projectId:string;id:string;entries:string[];revision:number}):ProjectTask{return this.tx(()=>{const t=this.assertTaskProject(i.projectId,i.id);if(t.revision!==i.revision)throw Error(STALE);const added=i.entries.map(s=>s.trim()).filter(Boolean);if(!added.length||added.length>MAX_EVIDENCE||added.some(s=>s.length>2000))throw Error('Provide 1–50 evidence entries, each up to 2,000 characters.');const evidence=[...new Set([...t.evidence,...added])];if(evidence.length>MAX_EVIDENCE||JSON.stringify(evidence).length>MAX_EVIDENCE_TOTAL)throw Error('Evidence history is full.');this.write(t,{evidence:JSON.stringify(evidence)});this.log(i.projectId,'user','task.evidence',`Added evidence to "${t.title}"`,t.id);return this.fresh(t.id)})}
 /** Opens an attempt for the task running in this chat, once per run. */
 beginAttempt(i:{chatId:string;runId:string;trigger?:TaskAttempt['trigger'];contextVersion?:number|null}):TaskAttempt|undefined{return this.tx(()=>{const t=this.taskForChat(i.chatId);if(!t)return undefined;const existing=this.db.prepare('SELECT * FROM attempts WHERE chat_id=? AND (run_id=? OR (run_id IS NULL AND status=?)) ORDER BY started_at DESC LIMIT 1').get(i.chatId,i.runId,'running') as Record<string,unknown>|undefined;if(existing){this.db.prepare('UPDATE attempts SET run_id=?,context_version=COALESCE(?,context_version) WHERE id=?').run(i.runId,i.contextVersion??null,String(existing.id));return attempt({...existing,run_id:i.runId,context_version:i.contextVersion??existing.context_version})}const a:TaskAttempt={id:randomUUID(),chatId:i.chatId,runId:i.runId,trigger:i.trigger??'user',startedAt:now(),endedAt:null,status:'running',contextVersion:i.contextVersion??null};this.db.prepare('INSERT INTO attempts VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(a.id,t.id,t.projectId,a.chatId,a.runId,a.trigger,a.startedAt,null,'running',a.contextVersion,null);return a})}
 private closeAttempts(chatId:string,status:AttemptStatus,error?:string){this.db.prepare("UPDATE attempts SET status=?,ended_at=?,error=? WHERE chat_id=? AND status='running'").run(status,now(),error?.slice(0,2000)??null,chatId)}
 /** Running attempts with their task, oldest first, for budget enforcement. */
 openAttempts(projectId?:string):{attempt:TaskAttempt;task:ProjectTask}[]{const rows=(projectId?this.db.prepare("SELECT * FROM attempts WHERE status='running' AND project_id=? ORDER BY started_at LIMIT 500").all(projectId):this.db.prepare("SELECT * FROM attempts WHERE status='running' ORDER BY started_at LIMIT 500").all()) as Record<string,unknown>[];return rows.flatMap(r=>{const t=this.getTask(String(r.task_id));return t?[{attempt:attempt(r),task:t}]:[]})}
 /** Replaces a settled run's generic reason, e.g. with the budget that stopped it. */
 annotateRun(taskId:string,reason:string){this.tx(()=>{const t=this.getTask(taskId);if(!t)return;this.write(t,{run_error:reason.slice(0,2000)});this.db.prepare("UPDATE attempts SET error=? WHERE task_id=? AND id=(SELECT id FROM attempts WHERE task_id=? ORDER BY started_at DESC LIMIT 1)").run(reason.slice(0,2000),taskId,taskId)})}
 createDecision(i:{projectId:string;title:string;rationale:string;scope:string;relatedTaskIds:string[]},actor:Actor='user'):ProjectDecision{const title=i.title.trim();if(!title||title.length>500||i.rationale.length>8000||i.scope.length>500)throw Error('Decision fields are invalid or exceed their limits.');const taskIds=[...new Set(i.relatedTaskIds)];if(taskIds.length>MAX_DEPS)throw Error('Too many related tasks.');return this.tx(()=>{for(const id of taskIds)this.assertTaskProject(i.projectId,id);const ts=now(),d:ProjectDecision={id:randomUUID(),projectId:i.projectId,title,rationale:i.rationale,author:actor,scope:i.scope,relatedTaskIds:taskIds,status:'active',supersededById:null,createdAt:ts,updatedAt:ts};this.db.prepare('INSERT INTO decisions VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(d.id,d.projectId,d.title,d.rationale,d.author,d.scope,JSON.stringify(taskIds),d.status,null,ts,ts);this.log(i.projectId,actor,'decision.create',`Decision recorded: ${title}`,d.id);return d})}
 editDecision(i:{projectId:string;id:string;title?:string;rationale?:string;scope?:string;relatedTaskIds?:string[]},actor:Actor='user'):ProjectDecision{return this.tx(()=>{const d=this.assertDecisionProject(i.projectId,i.id);if(d.status==='superseded')throw Error('Superseded decisions are read-only. Edit the replacement instead.');const title=i.title===undefined?d.title:i.title.trim(),rationale=i.rationale??d.rationale,scope=i.scope??d.scope,related=i.relatedTaskIds===undefined?d.relatedTaskIds:[...new Set(i.relatedTaskIds)];if(!title||title.length>500||rationale.length>8000||scope.length>500||related.length>MAX_DEPS)throw Error('Decision fields are invalid or exceed their limits.');for(const id of related)this.assertTaskProject(i.projectId,id);const ts=now();this.db.prepare('UPDATE decisions SET title=?,rationale=?,scope=?,related_task_ids=?,updated_at=? WHERE id=?').run(title,rationale,scope,JSON.stringify(related),ts,d.id);this.log(i.projectId,actor,'decision.edit',`Edited decision: ${title}`,d.id);return {...d,title,rationale,scope,relatedTaskIds:related,updatedAt:ts}})}
 supersedeDecision(i:{projectId:string;id:string;replacementId:string},actor:Actor='user'):ProjectDecision{return this.tx(()=>{const old=this.assertDecisionProject(i.projectId,i.id),replacement=this.assertDecisionProject(i.projectId,i.replacementId);if(old.id===replacement.id)throw Error('A decision cannot supersede itself.');if(old.status==='superseded')throw Error('Decision is already superseded.');if(replacement.status==='superseded')throw Error('Replacement decision is already superseded.');let cursor:ProjectDecision|undefined=replacement;const seen=new Set<string>();while(cursor){if(cursor.id===old.id)throw Error('Superseding would create a decision cycle.');if(seen.has(cursor.id))throw Error('Decision supersession chain is corrupt.');seen.add(cursor.id);cursor=cursor.supersededById?this.getDecision(cursor.supersededById):undefined;}const ts=now();this.db.prepare('UPDATE decisions SET status=?,superseded_by_id=?,updated_at=? WHERE id=? AND project_id=? AND status=?').run('superseded',replacement.id,ts,old.id,i.projectId,'active');this.log(i.projectId,actor,'decision.supersede',`Decision "${old.title}" superseded by "${replacement.title}"`,old.id);return {...old,status:'superseded',supersededById:replacement.id,updatedAt:ts}})}
 exportProject(project:Project,folders:Folder[],chats:ProjectChatReference[]):ProjectExport{return {schemaVersion:2,exportedAt:now(),project,folders,chats:bounded(chats,MAX_ROWS),tasks:this.listTasks(project.id),decisions:this.listDecisions(project.id),activity:this.listActivity(project.id,200)}}
 /** Archived Projects are suspended: no task may start a new agent run until restored. */
 isSuspended(projectId:string):boolean{return Boolean(this.db.prepare('SELECT 1 FROM suspended_projects WHERE project_id=?').get(projectId))}
 setSuspended(projectId:string,suspended:boolean){if(suspended)this.db.prepare('INSERT OR IGNORE INTO suspended_projects VALUES(?,?)').run(projectId,now());else this.db.prepare('DELETE FROM suspended_projects WHERE project_id=?').run(projectId)}
 /** Exact counts plus the first 50 tasks, running first, for archive and delete previews. */
 taskImpact(projectId:string):{total:number;running:number;open:number;items:{id:string;title:string;status:TaskStatus}[]}{const count=(where:string)=>Number((this.db.prepare(`SELECT COUNT(*) AS n FROM tasks WHERE project_id=?${where}`).get(projectId) as {n:number}).n);const items=(this.db.prepare("SELECT id,title,status FROM tasks WHERE project_id=? ORDER BY status IN ('running','needs-input') DESC,updated_at DESC LIMIT 50").all(projectId) as {id:string;title:string;status:string}[]).map(({id,title,status})=>({id,title,status:LEGACY_STATUS[stateOf(status)]}));return {total:count(''),running:count(" AND status IN ('running','needs-input')"),open:count(" AND status IN ('backlog','todo','running','needs-input','blocked','review','failed')"),items}}
 /** Records a Project change in the activity feed. */
 record(projectId:string,kind:string,summary:string,refId:string|null=null,actor:Actor='user'){this.log(projectId,actor,kind,summary,refId)}
 schedule(projectId:string):SchedulerSettings{const r=this.db.prepare('SELECT * FROM schedules WHERE project_id=?').get(projectId) as Record<string,unknown>|undefined;return r?{autoDispatch:Boolean(r.auto_dispatch),paused:Boolean(r.paused),concurrency:Number(r.concurrency),budgetMinutes:Number(r.budget_minutes),permissionMode:MODES.includes(r.permission_mode as ChatPermissionMode)?r.permission_mode as ChatPermissionMode:'workspace',updatedAt:String(r.updated_at)}:{autoDispatch:false,paused:false,concurrency:2,budgetMinutes:30,permissionMode:'workspace',updatedAt:null}}
 setSchedule(projectId:string,patch:Partial<Omit<SchedulerSettings,'updatedAt'>>,actor:Actor='user'):SchedulerSettings{const cur=this.schedule(projectId),next={...cur,...patch};if(!Number.isSafeInteger(next.concurrency)||next.concurrency<1||next.concurrency>8)throw Error('Concurrency must be 1–8.');if(!Number.isSafeInteger(next.budgetMinutes)||next.budgetMinutes<1||next.budgetMinutes>1440)throw Error('Run budget must be 1–1,440 minutes.');if(!MODES.includes(next.permissionMode))throw Error('Invalid permission mode.');return this.tx(()=>{this.db.prepare('INSERT INTO schedules VALUES(?,?,?,?,?,?,?) ON CONFLICT(project_id) DO UPDATE SET auto_dispatch=excluded.auto_dispatch,paused=excluded.paused,concurrency=excluded.concurrency,budget_minutes=excluded.budget_minutes,permission_mode=excluded.permission_mode,updated_at=excluded.updated_at').run(projectId,next.autoDispatch?1:0,next.paused?1:0,next.concurrency,next.budgetMinutes,next.permissionMode,now());const said:string[]=[];if(next.autoDispatch!==cur.autoDispatch)said.push(next.autoDispatch?'turned on auto-dispatch':'turned off auto-dispatch');if(next.paused!==cur.paused)said.push(next.paused?'paused dispatch':'resumed dispatch');if(next.concurrency!==cur.concurrency)said.push(`concurrency ${next.concurrency}`);if(next.budgetMinutes!==cur.budgetMinutes)said.push(`run budget ${next.budgetMinutes} min`);if(next.permissionMode!==cur.permissionMode)said.push(`agent access ${next.permissionMode}`);if(said.length)this.log(projectId,actor,'project.scheduler',`Scheduler: ${said.join(', ')}`,null);return this.schedule(projectId)})}
 /** Leases stop two dispatchers from starting the same task. Expired leases are taken over. */
 /** `limit` and `revision` make the claim itself enforce the Project's capacity and the planned revision, so a stale plan in this or another process cannot overbook or repeat a start. */
 acquireLease(projectId:string,taskId:string,holder:string,ttlMs:number,at=Date.now(),limit?:number,revision?:number):boolean{return this.tx(()=>{this.db.prepare('DELETE FROM leases WHERE project_id=? AND expires_at<=?').run(projectId,at);const r=this.db.prepare('SELECT holder,expires_at FROM leases WHERE task_id=?').get(taskId) as {holder:string;expires_at:number}|undefined;if(r&&r.holder!==holder&&Number(r.expires_at)>at)return false;if(revision!==undefined){const t=this.db.prepare('SELECT revision,status FROM tasks WHERE id=? AND project_id=?').get(taskId,projectId) as {revision:number;status:string}|undefined;if(!t||Number(t.revision)!==revision||!['todo','failed'].includes(t.status))return false}if(limit!==undefined&&!r){if(this.occupied(projectId,at,taskId)>=limit)return false}this.db.prepare('INSERT INTO leases VALUES(?,?,?,?) ON CONFLICT(task_id) DO UPDATE SET holder=excluded.holder,expires_at=excluded.expires_at').run(taskId,projectId,holder,at+ttlMs);return true})}
 /** Extends a claim only for its own holder; false means the claim was lost. */
 renewLease(taskId:string,holder:string,ttlMs:number,at=Date.now()):boolean{try{this.db.exec('PRAGMA busy_timeout=250');return this.db.prepare('UPDATE leases SET expires_at=? WHERE task_id=? AND holder=? AND expires_at>?').run(at+ttlMs,taskId,holder,at).changes>0}finally{try{this.db.exec('PRAGMA busy_timeout=3000')}catch{/* closed */}}}
 /** Latest revision whose handoff a provider accepted, so a lost state write never repeats it. */
 acceptedRevisions(projectId:string):Map<string,number>{return new Map((this.db.prepare('SELECT task_id,revision FROM dispatch_receipts WHERE project_id=?').all(projectId) as {task_id:string;revision:number}[]).map(r=>[r.task_id,Number(r.revision)]))}
 recordAccepted(projectId:string,taskId:string,revision:number,at=Date.now()){this.writeReceipt(projectId,taskId,revision,at)}
 private writeReceipt(projectId:string,taskId:string,revision:number,at:number){this.db.prepare('INSERT INTO dispatch_receipts VALUES(?,?,?,?) ON CONFLICT(task_id) DO UPDATE SET revision=excluded.revision,accepted_at=excluded.accepted_at').run(taskId,projectId,revision,at)}
 releaseLease(taskId:string,holder:string){this.db.prepare('DELETE FROM leases WHERE task_id=? AND holder=?').run(taskId,holder)}
 leasedTasks(projectId:string,at=Date.now()):string[]{return (this.db.prepare('SELECT task_id FROM leases WHERE project_id=? AND expires_at>?').all(projectId,at) as {task_id:string}[]).map(r=>r.task_id)}
 instructions(projectId:string):ProjectInstructions{const r=this.db.prepare('SELECT * FROM instructions WHERE project_id=? ORDER BY version DESC LIMIT 1').get(projectId) as Record<string,unknown>|undefined;return r?{version:Number(r.version),text:String(r.text),updatedAt:String(r.created_at)}:{version:0,text:'',updatedAt:null}}
 setInstructions(projectId:string,text:string,baseVersion:number,actor:Actor='user'):ProjectInstructions{if(text.length>32768||text.includes('\0'))throw Error('Instructions exceed 32,768 characters.');return this.tx(()=>{const cur=this.instructions(projectId);if(cur.version!==baseVersion)throw Error('The instructions changed since you opened them. Reload and apply your edit again.');if(cur.text===text)return cur;this.db.prepare('INSERT INTO instructions VALUES(?,?,?,?)').run(projectId,cur.version+1,text,now());this.log(projectId,actor,'project.instructions',text.trim()?`Updated project instructions to v${cur.version+1}`:'Cleared project instructions',null);return this.instructions(projectId)})}
 goalVersion(projectId:string):number{const r=this.db.prepare('SELECT MAX(version) AS v FROM goal_versions WHERE project_id=?').get(projectId) as {v:number|null};return r.v==null?1:Number(r.v)}
 /** Keeps a version history of the shared goal; the first change also records the original as v1. */
 recordGoal(projectId:string,previous:string,goal:string):number{if(previous===goal)return this.goalVersion(projectId);return this.tx(()=>{const ts=now(),has=this.db.prepare('SELECT 1 FROM goal_versions WHERE project_id=?').get(projectId);if(!has)this.db.prepare('INSERT INTO goal_versions VALUES(?,?,?,?)').run(projectId,1,previous,ts);const v=this.goalVersion(projectId)+1;this.db.prepare('INSERT INTO goal_versions VALUES(?,?,?,?)').run(projectId,v,goal,ts);return v})}
 /** Version of the Project-level context packet: bumps whenever its content hash changes. */
 packetVersion(projectId:string,content:string):number{const hash=createHash('sha256').update(content).digest('hex');return this.tx(()=>{const r=this.db.prepare('SELECT version,hash FROM context_packets WHERE project_id=? ORDER BY version DESC LIMIT 1').get(projectId) as {version:number;hash:string}|undefined;if(r?.hash===hash)return Number(r.version);const v=(r?Number(r.version):0)+1;this.db.prepare('INSERT INTO context_packets VALUES(?,?,?,?)').run(projectId,v,hash,now());this.db.prepare('DELETE FROM context_packets WHERE project_id=? AND version<?').run(projectId,v-20);return v})}
 coordinator(projectId:string):string|null{const r=this.db.prepare('SELECT chat_id FROM coordinators WHERE project_id=?').get(projectId) as {chat_id:string}|undefined;return r?.chat_id??null}
 coordinatorProject(chatId:string):string|null{const r=this.db.prepare('SELECT project_id FROM coordinators WHERE chat_id=?').get(chatId) as {project_id:string}|undefined;return r?.project_id??null}
 setCoordinator(projectId:string,chatId:string){this.db.prepare('INSERT INTO coordinators VALUES(?,?,?) ON CONFLICT(project_id) DO UPDATE SET chat_id=excluded.chat_id,created_at=excluded.created_at').run(projectId,chatId,now());this.log(projectId,'user','project.coordinator','Started the project coordinator',chatId)}
 coordinatorMarks(projectId:string):Map<string,{state:'applied'|'dismissed';error?:string}>{return new Map((this.db.prepare('SELECT key,state,error FROM coordinator_marks WHERE project_id=?').all(projectId) as {key:string;state:'applied'|'dismissed';error:string|null}[]).map(r=>[r.key,{state:r.state,...(r.error?{error:r.error}:{})}]))}
 markProposal(projectId:string,key:string,state:'applied'|'dismissed'){this.db.prepare('INSERT OR REPLACE INTO coordinator_marks VALUES(?,?,?,?,?)').run(projectId,key,state,null,now())}
 /** Removes every task, decision, activity row and suspension for a deleted Project. */
 purgeProject(projectId:string){this.tx(()=>{for(const table of ['group_brief_results','group_brief_checks','group_brief_delivery','group_briefs','group_steps','group_assignments','group_aliases','team_queue','group_aliases','team_plans','suggestion_task_keys','tasks','decisions','activity','suspended_projects','attempts','schedules','leases','dispatch_receipts','instructions','goal_versions','context_packets','coordinators','coordinator_marks'])this.db.prepare(`DELETE FROM ${table} WHERE project_id=?`).run(projectId)})}
 close(){this.db.close()}
}

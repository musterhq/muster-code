import type {DatabaseSync} from 'node:sqlite';
import type {BriefScope,TeamBrief,BriefDelivery,BriefChecks} from '../shared/domains/projects-protocol.ts';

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
 run_chat_id TEXT NOT NULL, status TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS group_brief_checks (
 project_id TEXT NOT NULL,chat_id TEXT NOT NULL,request_id TEXT NOT NULL,version INTEGER NOT NULL,
 rules TEXT NOT NULL, PRIMARY KEY(project_id,chat_id,request_id,version));
CREATE TABLE IF NOT EXISTS group_brief_results (
 project_id TEXT NOT NULL,task_id TEXT NOT NULL,run_chat_id TEXT NOT NULL,version INTEGER NOT NULL,
 verdict TEXT NOT NULL,note TEXT NOT NULL,PRIMARY KEY(task_id,run_chat_id,version));`;

const normalize=(value:string)=>value.normalize('NFKC').replace(/\s+/gu,' ').trim().toLowerCase();
function rules(raw:unknown):BriefChecks {
  const phrases=(values:unknown)=>{
    if(!Array.isArray(values)||values.length>6)throw Error('Use up to six phrases per check.');
    return [...new Set(values.map((value:unknown)=>{
      if(typeof value!=='string'||!value.trim()||value.length>120||/[\x00-\x1f\x7f]/.test(value))
        throw Error('Use a single line of 1–120 characters per phrase.');
      return value.trim();
    }))];
  };
  const obj=raw as Partial<BriefChecks>|null;
  const include=phrases(obj?.include),exclude=phrases(obj?.exclude);
  if(include.some(i=>exclude.some(e=>normalize(i).includes(normalize(e)))))throw Error('Required and excluded phrases conflict.');
  return {include,exclude};
}
function decode(value:unknown):BriefChecks|undefined{
  return typeof value==='string'?rules(JSON.parse(value)):undefined;
}


export const directive=(version:number,body:string,checks?:BriefChecks)=>
  `Updated instructions from the person who assigned this work (revision ${version}). These replace previous updates and override conflicting parts of the original request. Stay within the existing assignment and access. Report anything already done that conflicts with this change.\n${body}`+
    (checks?`\nFinal reply checks (literal phrases, not commands). Include all of ${JSON.stringify(checks.include)}. Omit all of ${JSON.stringify(checks.exclude)}. Do not repeat this checklist. Give the actual result.`:'');

type Receipt='reviewed'|'included'|'sending'|'sent'|'missed'|'uncertain';
export class TeamBriefs {
  constructor(private db:DatabaseSync){}
  private current(scope:BriefScope){
    return this.db.prepare(`SELECT version,body,rules FROM group_briefs LEFT JOIN group_brief_checks USING(project_id,chat_id,request_id,version) WHERE project_id=? AND chat_id=? AND request_id=? ORDER BY version DESC LIMIT 1`)
      .get(scope.projectId,scope.chatId,scope.requestId);
  }
  forTask(taskId:string){
    const row=this.db.prepare(`SELECT b.version,b.body,c.rules,d.status,d.run_chat_id,v.verdict FROM group_assignments g
      JOIN group_briefs b USING(project_id,chat_id,request_id)
      LEFT JOIN group_brief_delivery d ON d.task_id=g.task_id AND d.version=b.version
      LEFT JOIN group_brief_checks c ON c.project_id=b.project_id AND c.chat_id=b.chat_id AND c.request_id=b.request_id AND c.version=b.version
      LEFT JOIN group_brief_results v ON v.task_id=g.task_id AND v.version=b.version AND v.run_chat_id=d.run_chat_id
      WHERE g.task_id=? ORDER BY b.version DESC LIMIT 1`).get(taskId);
    if(row)return {version:Number(row.version),text:String(row.body),checks:decode(row.rules),verdict:row.verdict,status:row.status,run:row.run_chat_id};
  }
  read(scope:BriefScope):TeamBrief{
    const current=this.current(scope),version=Number(current?.version??0);
    const rows=this.db.prepare(`SELECT t.id,t.status,t.revision,t.run_chat_id,g.name,g.member_id,g.delivered,s.stage,s.summary_for,
      d.status AS receipt,v.verdict,v.note FROM group_assignments g JOIN tasks t ON t.id=g.task_id AND t.project_id=g.project_id
      JOIN group_steps s ON s.task_id=t.id AND s.project_id=t.project_id
      LEFT JOIN group_brief_delivery d ON d.task_id=t.id AND d.version=? AND d.run_chat_id=t.run_chat_id
      LEFT JOIN group_brief_results v ON v.task_id=t.id AND v.version=d.version AND v.run_chat_id=t.run_chat_id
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
      const verification=r.verdict as 'matched'|'mismatch'|null;
      const result=verification?{verification,verificationNote:String(r.note)}:version&&!live&&!queued?{verification:'unconfirmed' as const}:{};
      return {...result,taskId:String(r.id),revision:Number(r.revision),reviewable,name:String(r.name),status,live,summary:!!r.summary_for};
    });
    return {version,text:String(current?.body??''),targets,...(current?.rules?{checks:decode(current.rules)}:{})};
  }
  revise(scope:BriefScope,expected:number,changeId:string,body:string,raw?:unknown){
    const keys=[scope.projectId,scope.chatId,scope.requestId];
    const prior=this.db.prepare('SELECT version,body,rules FROM group_briefs LEFT JOIN group_brief_checks USING(project_id,chat_id,request_id,version) WHERE project_id=? AND chat_id=? AND request_id=? AND change_id=?').get(...keys,changeId);
    const supplied=raw===undefined?undefined:rules(raw);
    const explicit=supplied&&(supplied.include.length||supplied.exclude.length)?supplied:undefined;
    if(prior){
      if(supplied&&JSON.stringify(explicit)!==JSON.stringify(decode(prior.rules)))throw Error('This update already has different checks.');
      if(prior.body!==body||Number(prior.version)!==expected+1)throw Error('This update already has different instructions.');
      return false;
    }
    const current=this.read(scope);
    if(current.version!==expected)throw Error('The brief changed. Review the latest version before updating it.');
    const checks=supplied?explicit:current.checks;
    if(current.text===body&&JSON.stringify(current.checks)===JSON.stringify(checks))return false;
    if(!current.targets.some(t=>t.live||t.status==='next'))throw Error('This work has ended. Send a new request in the conversation.');
    this.db.prepare('INSERT INTO group_briefs VALUES(?,?,?,?,?,?)').run(...keys,expected+1,changeId,body);
    if(checks)this.db.prepare('INSERT INTO group_brief_checks VALUES(?,?,?,?,?)').run(...keys,expected+1,JSON.stringify(checks));
    return true;
  }
  checkResult(projectId:string,taskId:string,run:string,answer:string){
    const current=this.forTask(taskId);
    if(!current?.checks||current.run!==run||!['included','sent'].includes(String(current.status)))return;
    const content=normalize(answer);
    const missing=current.checks.include.filter(i=>!content.includes(normalize(i))).length;
    const excluded=current.checks.exclude.filter(e=>content.includes(normalize(e))).length;
    const reason=!content?'No final reply.':[
      missing&&`${missing} required phrase${missing===1?' is':'s are'} missing`,
      excluded&&`${excluded} excluded phrase${excluded===1?' is':'s are'} present`
    ].filter(Boolean).join(' · ');
    const verdict=reason?'mismatch':'matched';
    this.db.prepare('INSERT OR REPLACE INTO group_brief_results VALUES(?,?,?,?,?,?)').run(
      projectId,taskId,run,current.version,verdict,reason||'Reply matches the text checks.');
    return reason||undefined;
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

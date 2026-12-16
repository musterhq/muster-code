import type {BridgeContext} from './bridge.ts';
import {describeSchedule} from '../automation-schedule.ts';
import {redactSecrets} from '../secret-redaction.ts';
import type {MobileProjectOverview,MobileProjectOverviewRow} from '../../shared/mobile/project-overview.ts';

export async function loadProjectOverview(ctx:BridgeContext,projectId:string):Promise<MobileProjectOverview|null>{
  const snapshot=await ctx.snapshot();
  const project=snapshot.projects.find(item=>item.id===projectId&&!item.archived);
  if(!project)return null;
  const clean=(value:string,max=280)=>redactSecrets(ctx.scrub?.(value)??value).replace(/[\u0000-\u001f]/g,' ').trim().slice(0,max);
  const sections:MobileProjectOverview['sections']={roster:null,context:null,memory:null,ledger:null,schedules:null,automations:null};
  const chats=new Set(snapshot.chats.filter(chat=>chat.projectId===projectId&&!chat.archived).map(c=>c.id));
  const uniqueFolder=(id:string)=>project.folderIds.includes(id)&&!snapshot.projects.some(other=>other.id!==projectId&&other.folderIds.includes(id));
  // Keep each unavailable section distinct from a successful, empty result.
  const read=async(action:()=>Promise<void>)=>{try{await action();}catch{/* Unavailable on this host. */}};
  await Promise.all([
    read(async()=>{
      const {members}=await ctx.invoke('project.members.list',{projectId});
      sections.roster=members.filter(m=>!m.revokedAt&&m.id!=='agent').slice(0,100).map(m=>({
        id:m.id,title:clean(m.name,120),detail:m.title?clean(m.title,120):m.kind==='agent'?'Agent':m.role,isAgent:m.kind==='agent',...(m.avatar?{avatar:m.avatar}:{}),
        ...(m.runner?.model?{meta:clean(m.runner.model,120)}:{})
      }));
    }),
    read(async()=>{
      const work=await ctx.invoke('project.work',{projectId,activityLimit:1});
      const context:MobileProjectOverviewRow[]=[];
      if(work.instructions.text)context.push({id:'instructions',title:'Project instructions',detail:clean(work.instructions.text,1200)});
      for(const f of snapshot.folders.filter(f=>project.folderIds.includes(f.id)))context.push({id:f.id,title:clean(f.name),detail:f.id===project.primaryFolderId?'Primary folder':'Folder'});
      for(const ref of (work.context.sources??[]).slice(0,50))context.push({id:ref.id,title:clean(ref.title),detail:ref.kind});
      sections.context=context;
      const scheduler=work.scheduler;
      sections.schedules=[{id:'dispatch',title:'Team dispatch',detail:scheduler.paused?'Paused':scheduler.autoDispatch?'Automatic':'Manual',meta:scheduler.concurrency+' concurrent tasks'}];
    }),
    read(async()=>{
      const memories=await ctx.invoke('memory.list',{folderId:'project:'+projectId});
      sections.memory=memories.filter(item=>item.scopes.some(scope=>scope.id===projectId||scope.id==='project:'+projectId)).slice(0,80)
        .map(m=>({id:m.id,title:clean(m.kind),detail:clean(m.summary,600),meta:m.observedAt}));
    }),
    read(async()=>{
      const ledger=await ctx.invoke('paperclip.ledger',{limit:200});
      sections.ledger=ledger.entries.filter(row=>row.projectId?row.projectId===projectId:!!row.chatId&&chats.has(row.chatId)).slice(0,80)
        .map(row=>({id:row.id,title:clean(row.agent||row.trigger),detail:clean(row.outcome),meta:row.endedAt,...(row.chatId&&chats.has(row.chatId)?{chatId:row.chatId}:{})}));
    }),
    read(async()=>{
      const routines=await ctx.invoke('automations.list',undefined);
      sections.automations=routines.filter(({target})=>target.kind==='chat'?chats.has(target.chatId):
        target.projectId?target.projectId===projectId:target.kind==='new'&&!!target.folderId&&uniqueFolder(target.folderId))
        .slice(0,80).map(a=>({id:a.id,title:clean(a.name),detail:a.paused?'Paused':describeSchedule(a.schedule,a.timezone),...(a.nextRunAt?{meta:a.nextRunAt}:{})}));
    }),
  ]);
  if(sections.automations)sections.schedules=[...(sections.schedules??[]),...sections.automations.filter(row=>row.meta)];
  return {id:project.id,name:clean(project.name,160),goal:clean(project.goal,1000),sections};
}

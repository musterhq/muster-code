import React,{useEffect,useId,useMemo,useRef,useState} from 'react';
import {Check,ChevronRight,FileText,Pencil,Search,Send,Sparkles,Square,Terminal,X} from 'lucide-react';
import type {TimelineItem} from '../../shared/protocol';
import {ImageThumbs,McpGlyph,ToolCard,ToolGlyph} from './ToolCard';
import {classifyTool} from './toolPresentation';
import type {SubagentActivity,SubagentLifecycleEvent} from '../subagentActivity';
import {activityApp,activityKind,segmentActivity,subagentRowLabel,subagentRowReason,activitySummary,viewedImages,type ActivitySegment} from './activityGrouping';
import {AgentGlyph} from '../agentIdentity';
import {selectSubagent} from '../subagentActivity';
import {getState,openSubagentsTab} from '../store';
import './activity-group.css';
import {FailedTools,Loader,useVisibleNow} from './TurnStatus';
import {formatDuration} from './turnStatusModel';
import {ModelMark,modelLabel} from './modelVendor';
import type {SubagentRowAgent} from './activityGrouping';
import {AppGlyph} from './AppGlyph';
import {Collapsible} from '@base-ui/react/collapsible';

const disclosures=new Map<string,{open:boolean;page:number;manual:boolean}>();
function remember(id:string,open:boolean,page:number,manual:boolean){disclosures.delete(id);disclosures.set(id,{open,page,manual});if(disclosures.size>200)disclosures.delete(disclosures.keys().next().value!);}
/** Codex: one agent opens its own transcript in the right pane; a merged row opens the list. */
function openAgents(chatId:string,threadId:string|null){const {snapshot}=getState(),chat=snapshot?.chats.find(chat=>chat.id===chatId);selectSubagent(chatId,threadId);openSubagentsTab(chatId,chat?.folderId??snapshot?.folders[0]?.id,chat?.title||'Conversation');}
function SubagentRow({row}:{row:Extract<ActivitySegment,{kind:'subagents'}>}) {
  // Design 2027-01: one row per agent — provider mark, name, model, live status with the latest action, elapsed, state.
  const ref=useRef<HTMLDivElement>(null),live=row.agents.some(agent=>agent.state==='working'),now=useVisibleNow(ref,live);
  const working=row.agents.filter(agent=>agent.state==='working').length;
  return <div ref={ref} className={`subagent-block is-${row.event}`}>
    {row.agents.length>1&&<div className="subagent-group-head">
      {working?<Loader kind="tool" size={12}/>:<span className="subagent-group-done" aria-hidden="true"/>}
      <span>{working?`Waiting on ${working} of ${row.agents.length} sub-agents`:`${row.agents.length} sub-agents finished`}</span>
      <span className="subagent-group-marks" aria-hidden="true">{row.agents.map(agent=><ModelMark key={agent.id} model={{id:agent.model??'',name:agent.model??''}} provider={{id:'subagent',name:agent.model??agent.name}} size={14}/>)}</span>
    </div>}
    {row.agents.map(agent=><SubagentAgentRow key={agent.id} agent={agent} chatId={row.chatId} now={now} event={row.event}/>)}
  </div>;
}
function actionGlyph(text:string){return /^(run|test|npm|pnpm|yarn|python|cargo|go )/i.test(text)?Terminal:/^(read|open|look)/i.test(text)?FileText:/^(edit|writ|patch|add)/i.test(text)?Pencil:/^(search|find|grep|rg)/i.test(text)?Search:Sparkles;}
function SubagentAgentRow({agent,chatId,now,event}:{agent:SubagentRowAgent;chatId:string;now:number;event:string}) {
  const state=agent.state==='failed'?'failed':agent.stopped?'stopped':agent.state==='working'?'working':agent.state==='done'||event==='finished'?'done':'idle';
  const start=agent.startedAt?Date.parse(agent.startedAt):NaN,end=state==='working'?now:agent.updatedAt?Date.parse(agent.updatedAt):NaN;
  const elapsed=Number.isFinite(start)&&Number.isFinite(end)?formatDuration(Math.max(0,end-start)):'';
  const text=state==='failed'?(agent.reason??'Failed, no reason given'):state==='stopped'?'Stopped by you':(agent.activity??(state==='working'?'Starting…':'Finished'));
  const Glyph=state==='working'?actionGlyph(text):null;
  return <div className={`subagent-row-wrap is-${state}`}>
    <button type="button" className={`activity-summary subagent-row is-${state==='done'?'finished':state}`} title={`${agent.name}${agent.model?` · ${agent.model}`:''} · Open transcript`} onClick={()=>openAgents(chatId,agent.id)}>
      <ModelMark model={{id:agent.model??'',name:agent.model??''}} provider={{id:'subagent',name:agent.model??agent.name}} size={16}/>
      <span className="subagent-row-name">{agent.name}</span>
      {agent.model&&<span className="subagent-row-model">{modelLabel(agent.model)}</span>}
      <span className="subagent-row-status">{Glyph&&<Glyph size={13} aria-hidden="true"/>}{state==='done'&&<Check size={13} aria-hidden="true"/>}{state==='failed'&&<X size={13} aria-hidden="true"/>}{state==='stopped'&&<Square size={11} aria-hidden="true"/>}<span>{text}</span></span>
      {elapsed&&<span className="subagent-row-time">{elapsed}</span>}
      {state==='working'&&<Loader kind="tool" size={12}/>}
    </button>
    {state==='working'&&<span className="subagent-row-actions">
      <button type="button" onClick={()=>openAgents(chatId,agent.id)} aria-label={`Steer ${agent.name}`}><Send size={12}/>Steer</button>
      <button type="button" className="is-stop" aria-label={`Stop ${agent.name}`}><Square size={10}/>Stop</button>
    </span>}
  </div>;
}
/** `reveal` names an item holding the active find match: its group, page and card open.
 * `live`: this activity is still the tail of a running turn, so it stays open between tool calls. */
export function ActivityGroup({items,reveal,live=false,prior,agents}:{items:TimelineItem[];reveal?:string;live?:boolean;prior?:ReadonlyMap<string,SubagentLifecycleEvent>;agents?:readonly SubagentActivity[]}) {
  const segments=useMemo(()=>segmentActivity(items,prior,agents),[items,items.length,prior,agents]);
  if(segments.length===1&&segments[0].kind==='tools')return <ToolGroup items={segments[0].items} reveal={reveal} live={live}/>;
  return <>{segments.map((segment,index)=>segment.kind==='tools'?<ToolGroup key={segment.id} items={segment.items} reveal={reveal} live={live&&index===segments.length-1}/>:<SubagentRow key={segment.id} row={segment}/>)}</>;
}
const PAGE=40;
function ToolGroup({items,reveal,live}:{items:TimelineItem[];reveal?:string;live:boolean}) {
  const key=items[0]?.id??'';
  const active=items.some(item=>item.status==='running'),working=active||live;
  const [open,setOpen]=useState(()=>disclosures.get(key)?.open??working),[page,setPage]=useState(()=>disclosures.get(key)?.page??0);const id=useId();
  // Codex: a group that finishes (no running tool and no longer the live tail) collapses to its
  // one-line summary unless the reader chose otherwise; gaps between tool calls do not flicker it.
  const manual=useRef(disclosures.get(key)?.manual??false),wasWorking=useRef(working);
  useEffect(()=>{if(wasWorking.current&&!working&&!manual.current&&open){setOpen(false);remember(key,false,page,false);}else if(!wasWorking.current&&working&&!manual.current&&!open){setOpen(true);remember(key,true,page,false);}wasWorking.current=working;},[working]);
  const revealIndex=reveal?items.findIndex(item=>item.id===reveal):-1;
  useEffect(()=>{if(revealIndex<0)return;setOpen(true);setPage(Math.floor(revealIndex/PAGE));},[reveal,revealIndex]);
  const changePage=(value:number)=>{setPage(value);remember(key,open,value,manual.current);};
  const lastPage=Math.max(0,Math.ceil(items.length/PAGE)-1),current=Math.min(page,lastPage);
  const {label,detail,failed}=activitySummary(items),glyph=activityKind(items),app=activityApp(items),images=useMemo(()=>viewedImages(items),[items]);
  const mcpItem=glyph.kind==='mcp'?items.find(item=>classifyTool(item.data).kind==='mcp'):undefined;
  if(items.length===1)return <ToolCard item={items[0]} reveal={revealIndex===0}/>;
  return <Collapsible.Root open={open} onOpenChange={value=>{manual.current=true;setOpen(value);remember(key,value,page,true);}} className="activity-group" role="region" aria-label="Agent activity">
    <Collapsible.Trigger className="activity-summary" title={label}>
      {app?<AppGlyph app={app.app} target={app.target} running={active}/>:glyph.kind==='mcp'&&mcpItem?<McpGlyph item={mcpItem} running={active}/>:<ToolGlyph kind={glyph.kind} running={active} image={glyph.image}/>}
      {detail&&<span className="activity-summary-text">{detail}</span>}<FailedTools count={failed}/><ChevronRight className="tool-chevron" size={13} aria-hidden="true"/></Collapsible.Trigger>
    {!open&&images.length>0&&<ImageThumbs item={items[0]} paths={images}/>}
    <Collapsible.Panel className="activity-disclosure"><div id={id} className="activity-details">
      {items.slice(current*PAGE,(current+1)*PAGE).map(item=><ToolCard key={item.id} item={item} reveal={item.id===reveal}/>)}
      {lastPage>0&&<div className="activity-pages"><button disabled={current===0} onClick={()=>changePage(current-1)}>Previous</button><span>{current*PAGE+1}–{Math.min((current+1)*PAGE,items.length)} of {items.length}</span><button disabled={current===lastPage} onClick={()=>changePage(current+1)}>Next</button></div>}
    </div></Collapsible.Panel>
  </Collapsible.Root>;
}

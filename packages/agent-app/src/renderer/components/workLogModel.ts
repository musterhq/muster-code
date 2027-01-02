/**
 * #1354: the work log's glyphs, group wording and timers, ported from the reference design's work-log presentation
 * (MIT, see THIRD_PARTY_NOTICES.md): one glyph per action, a group row named by what its steps have in common
 * ("Ran 1 command and read 1 file"), and elapsed times as "7s", "1m 05s", "1h 02m".
 */
import type {TimelineItem} from '../../shared/protocol';
import {classifyTool,executionDenied,type ToolPresentation} from './toolPresentation.ts';

/** The glyph a work-log row shows when no app or plugin mark replaces it. */
export type WorkEntryIconName = 'bot' | 'brain' | 'browser' | 'check' | 'list-todo' | 'circle-alert' | 'eye' | 'globe' | 'hammer'
  | 'message-circle' | 'search' | 'square-pen' | 'terminal' | 'wrench' | 'x' | 'zap';

/** What a step did, for the group row's wording and glyph. */
export type ToolGroupAction = 'read' | 'edit' | 'command' | 'search' | 'file-search' | 'code-search' | 'browser' | 'agent' | 'other';

const COLLAB_WAIT=(data:Record<string,unknown>|undefined)=>data?.type==='collabAgentToolCall'&&String(data.tool??'').toLowerCase()==='wait';

/** A step's action. `p` is the row's presentation when the caller already has it. */
export function toolGroupAction(item:Pick<TimelineItem,'data'>,p:ToolPresentation=classifyTool(item.data)):ToolGroupAction {
  switch(p.kind){
    case 'read':return 'read';
    case 'edit':return 'edit';
    case 'command':return 'command';
    case 'search':{
      if(p.web)return 'search';
      const command=typeof item.data?.command==='string'?item.data.command:'';
      return /^glob\s/.test(command)?'file-search':'code-search';
    }
    case 'list':return p.plan?'other':'file-search';
    case 'computer':return 'browser';
    case 'subagent':return 'agent';
    default:return 'other';
  }
}

/** A row's glyph: its action's, or what kind of tool it is. */
export function workEntryIconName(item:Pick<TimelineItem,'data'|'status'>,p:ToolPresentation=classifyTool(item.data)):WorkEntryIconName {
  if(p.plan)return 'list-todo';
  if(p.kind==='mcp'||p.kind==='skill')return 'hammer';
  if(p.kind==='generic')return 'wrench';
  return toolGroupSummaryIconName(toolGroupAction(item,p));
}

/** A group's glyph from what its steps have in common; mixed work is the hammer. */
export function toolGroupSummaryIconName(kind:ToolGroupAction|'dynamic-tool'|'mixed'):WorkEntryIconName {
  switch(kind){
    case 'read':return 'eye';
    case 'edit':return 'square-pen';
    case 'command':return 'terminal';
    case 'browser':return 'browser';
    case 'search':return 'globe';
    case 'file-search':case 'code-search':return 'search';
    case 'agent':return 'bot';
    case 'other':return 'wrench';
    case 'dynamic-tool':case 'mixed':return 'hammer';
  }
}

/** The group row's glyph: the running step's while one runs, else what every step shares. */
export function groupIconName(items:readonly TimelineItem[]):WorkEntryIconName {
  const running=items.findLast(item=>item.status==='running');
  if(running)return workEntryIconName(running);
  const icons=new Set(items.map(item=>workEntryIconName(item)));
  if(icons.size===1)return icons.values().next().value!;
  const actions=new Set(items.map(item=>toolGroupAction(item)));
  return actions.size===1?toolGroupSummaryIconName(actions.values().next().value!):'hammer';
}

const plural=(count:number,one:string,other:string)=>count===1?one:other;
function actionLabel(action:ToolGroupAction,count:number):string {
  switch(action){
    case 'read':return plural(count,`Read ${count} file`,`Read ${count} files`);
    case 'edit':return plural(count,`Changed ${count} file`,`Changed ${count} files`);
    case 'command':return plural(count,`Ran ${count} command`,`Ran ${count} commands`);
    case 'search':return plural(count,`Searched the web ${count} time`,`Searched the web ${count} times`);
    case 'file-search':return 'Searched files';
    case 'code-search':return plural(count,`Searched code ${count} time`,`Searched code ${count} times`);
    case 'browser':return plural(count,`Used browser ${count} time`,`Used browser ${count} times`);
    case 'agent':case 'other':return plural(count,`Used ${count} tool`,`Used ${count} tools`);
  }
}
/** Reads count files, edits count changed files; every other action counts its steps. */
function actionCount(action:ToolGroupAction,items:readonly TimelineItem[]):number {
  if(action==='read'||action==='edit'){
    const paths=new Set<string>();
    for(const item of items){const p=classifyTool(item.data);for(const path of p.paths?.length?p.paths:[p.subject||item.id])paths.add(path);}
    return paths.size;
  }
  return items.length;
}
/** A refused command or edit never happened: "Tried to run 1 command". */
function summarizeAction(action:ToolGroupAction,items:readonly TimelineItem[]):string {
  if(action!=='edit'&&action!=='command')return actionLabel(action,actionCount(action,items));
  const happened=items.filter(item=>!executionDenied(item.data));
  if(happened.length)return actionLabel(action,actionCount(action,happened));
  const count=actionCount(action,items);
  return action==='edit'?plural(count,`Tried to change ${count} file`,`Tried to change ${count} files`):plural(count,`Tried to run ${count} command`,`Tried to run ${count} commands`);
}
const priority=(action:ToolGroupAction)=>action==='command'||action==='edit'?0:action==='other'?2:1;
/** "A and b" for two, "A, b, and c" for more. */
export function joinClauses(items:readonly string[]):string {
  if(items.length===2)return `${items[0]} and ${items[1]}`;
  return new Intl.ListFormat('en',{style:'long',type:'conjunction'}).format(items);
}

/** The group row's sentence: each action once, in the order it first happened; past three, the two that matter most and a count of the rest. */
export function summarizeToolGroup(items:readonly TimelineItem[]):string {
  const unique=[...new Map(items.map(item=>[item.id,item])).values()];
  const groups=new Map<ToolGroupAction,TimelineItem[]>();
  for(const item of unique){const action=toolGroupAction(item);const list=groups.get(action);if(list)list.push(item);else groups.set(action,[item]);}
  const summaries=[...groups].map(([action,entries],index)=>({index,count:entries.length,priority:priority(action),label:summarizeAction(action,entries)}));
  const selected=summaries.length<=3?summaries:[...summaries].sort((a,b)=>a.priority-b.priority||a.index-b.index).slice(0,2).sort((a,b)=>a.index-b.index);
  const labels=selected.map(summary=>summary.label);
  const rest=unique.length-selected.reduce((count,summary)=>count+summary.count,0);
  if(rest>0)labels.push(plural(rest,`Performed ${rest} other action`,`Performed ${rest} other actions`));
  return joinClauses(labels.map((label,index)=>index===0?label:label.charAt(0).toLowerCase()+label.slice(1)));
}

/** The present-tense line for a running step: a command reads "Running · <what it does>". */
export function liveStep(p:ToolPresentation,data:Record<string,unknown>|undefined,subject:string):{state:string;subject:string} {
  const title=typeof data?.title==='string'?data.title.trim():'';
  if(p.kind==='command'&&!p.slash)return {state:'Running ·',subject:title||subject};
  return {state:p.runningVerb,subject};
}
export const liveStepLabel=(p:ToolPresentation,data:Record<string,unknown>|undefined,subject:string)=>{const step=liveStep(p,data,subject);return `${step.state}${step.subject?' '+step.subject:''}`;};
/** A finished command with a description reads as the description alone. */
export function settledCommandTitle(p:ToolPresentation,data:Record<string,unknown>|undefined):string|undefined {
  const title=typeof data?.title==='string'?data.title.trim():'';
  return p.kind==='command'&&!p.slash&&title?title:undefined;
}

/** "7s", "1m 05s", "1h 02m". */
export function formatElapsed(ms:number):string {
  const seconds=Math.max(0,Math.floor(ms/1000)),minutes=Math.floor(seconds/60);
  if(minutes===0)return `${seconds}s`;
  const hours=Math.floor(minutes/60);
  if(hours===0)return `${minutes}m ${String(seconds%60).padStart(2,'0')}s`;
  return `${hours}h ${String(minutes%60).padStart(2,'0')}m`;
}

import {showsVisual,subagentContext,type SubagentRoster,type TranscriptEntry} from './activityGrouping.ts';
import type {TimelineItem} from '../../shared/protocol';

export interface TurnSummary {id:string;rowIndex:number;prompt:string;response:string}
export interface TranscriptMatch {rowIndex:number;offset:number;itemId:string;occurrence:number}
export const MAX_TRANSCRIPT_MATCHES=5000;
/** Every occurrence in loaded prose and grouped activity, without depending on virtualized DOM.
 * `occurrence` is the ordinal within its row so the rendered row can mark the same hit. */
export function findTranscriptMatches(rows:readonly TranscriptEntry[],query:string):TranscriptMatch[] {
  const needle=query.trim().toLocaleLowerCase();if(!needle)return [];
  const matches:TranscriptMatch[]=[];
  for(let rowIndex=0;rowIndex<rows.length;rowIndex++){
    const row=rows[rowIndex],items=row.kind==='activity'?row.items:[row];let occurrence=0;
    // #1356: the context row is work-log chrome (hidden on a turn with no other work), not transcript text.
    if(row.kind==='notice'&&row.data?.kind==='context-sources')continue;
    for(const item of items){
      const text=item.text.toLocaleLowerCase();
      for(let offset=text.indexOf(needle);offset>=0;offset=text.indexOf(needle,offset+needle.length)){
        matches.push({rowIndex,offset,itemId:item.id,occurrence:occurrence++});
        if(matches.length>=MAX_TRANSCRIPT_MATCHES)return matches;
      }
    }
  }
  return matches;
}
const preview=(text:string,limit:number)=>{
  const normalized=text.slice(0,2000).replace(/\s+/g,' ').trim();
  return normalized.length>limit?normalized.slice(0,limit-1)+'…':normalized;
};
/** User rows are the only turn anchors. Tool/reasoning output is never promoted
 * to assistant prose. Reuse summaries/array when streaming past preview limits. */
/** #44: a child's report that woke the chat is labelled by what finished, not by the report's text. */
function promptText(row:{text:string;data?:Record<string,unknown>}):string {
  const data=row.data;
  return data?.kind==='delegation-report'?`${String(data.title??'A started chat')} ${data.state==='failed'?'failed':'finished'}${typeof data.summary==='string'?` · ${data.summary}`:''}`:row.text;
}
export function summarizeTurns(rows:readonly TranscriptEntry[],previous:readonly TurnSummary[]=[]):readonly TurnSummary[] {
  const prior=new Map(previous.map(turn=>[turn.id,turn]));
  const turns:TurnSummary[]=[];let current:TurnSummary|undefined;
  for(let rowIndex=0;rowIndex<rows.length;rowIndex++){
    const row=rows[rowIndex];
    if(row.kind==='user'){current={id:row.id,rowIndex,prompt:preview(promptText(row),150),response:''};turns.push(current);}
    else if(current&&row.kind==='assistant'&&!current.response)current.response=preview(row.text,240);
  }
  for(let i=0;i<turns.length;i++){
    const old=prior.get(turns[i].id),next=turns[i];
    if(old&&old.rowIndex===next.rowIndex&&old.prompt===next.prompt&&old.response===next.response)turns[i]=old;
  }
  return previous.length===turns.length&&turns.every((turn,index)=>turn===previous[index])?previous:turns;
}
/** #1245: the turns above a long chat's loaded page, from the digest of its older rows (every user message, with its
 *  turn's first reply in `replies`), summarized as the projection would. Their row indexes are negative and ascending,
 *  so `turnAtRow` still finds the turn a loaded row belongs to, including one that began above the page. */
export function summarizeOlderTurns(items:readonly TimelineItem[],replies:Readonly<Record<string,string>>={}):readonly TurnSummary[] {
  const turns:TurnSummary[]=[];
  for(const item of items)if(item.kind==='user'){const reply=replies[item.id];turns.push({id:item.id,rowIndex:0,prompt:preview(promptText(item),150),response:reply?preview(reply,240):''});}
  turns.forEach((turn,index)=>{turn.rowIndex=index-turns.length;});
  return turns;
}
/** A turn that began above a long chat's loaded page and has no reply there yet takes the first reply among the loaded
 *  rows before the next message, as the projection over the whole chat would. */
export function boundaryReply(older:readonly TurnSummary[]|undefined,rows:readonly TranscriptEntry[]):string {
  if(!older?.length||older.at(-1)!.response)return '';
  for(const row of rows){
    if(row.kind==='user')break;
    if(row.kind==='assistant'){const response=preview(row.text,240);if(response)return response;}
  }
  return '';
}
/** The older turns, then the loaded ones. */
export function joinTurns(older:readonly TurnSummary[]|undefined,turns:readonly TurnSummary[],reply=''):readonly TurnSummary[] {
  if(!older?.length)return turns;
  return [...(reply?[...older.slice(0,-1),{...older.at(-1)!,response:reply}]:older),...turns];
}
/** The timeline already groups every immutable update. Build navigation in that
 * same pass, caching prose prefixes and retaining the row index on text deltas.
 * There is no second per-token scan or DOM query. Arbitrary historical edits
 * still invalidate the corresponding immutable item, not an assumed suffix. */
export function createTimelineProjection(){
  const snippets=new WeakMap<TimelineItem,string>();
  let prior:{rows:TranscriptEntry[];turns:readonly TurnSummary[];rowIndexes:Map<string,number>}={rows:[],turns:[],rowIndexes:new Map()};
  let roster:SubagentRoster|undefined;
  return (items:readonly TimelineItem[])=>{
    const rows:TranscriptEntry[]=[],turns:TurnSummary[]=[];
    let current:TurnSummary|undefined,sameTurns=true,sameRows=true;
    const subagents=subagentContext(roster);
    const finish=()=>{
      if(!current)return;
      const old=prior.turns[turns.length];
      const next=old&&old.id===current.id&&old.rowIndex===current.rowIndex&&old.prompt===current.prompt&&old.response===current.response?old:current;
      sameTurns&&=next===old;turns.push(next);
    };
    for(const item of items){
      // Memory suggestions live in the Memory inbox, never inline in the transcript.
      if(item.kind==='notice'&&item.data?.kind==='memory-offer')continue;
      const last=rows.at(-1);
      if(item.kind==='tool'&&last?.kind==='activity'&&!last.visual&&!showsVisual(item)){last.items.push(item);subagents.see(last,item);continue;}
      const rowIndex=rows.length;
      sameRows&&=prior.rows[rowIndex]?.id===item.id;
      if(item.kind==='tool'){
        const row=subagents.open({kind:'activity',id:item.id,items:[item],...(showsVisual(item)?{visual:true as const}:{})});
        rows.push(row);subagents.see(row,item);
      } else rows.push(item);
      if(item.kind==='user'||item.kind==='assistant'){
        let text=snippets.get(item);
        if(text===undefined){text=preview(item.kind==='user'?promptText(item):item.text,item.kind==='user'?150:240);snippets.set(item,text);}
        if(item.kind==='user'){finish();current={id:item.id,rowIndex,prompt:text,response:''};}
        else if(current&&!current.response)current.response=text;
      }
    }
    finish();roster=subagents.finish();sameRows&&=rows.length===prior.rows.length;sameTurns&&=turns.length===prior.turns.length;
    prior={rows,turns:sameTurns?prior.turns:turns,rowIndexes:sameRows?prior.rowIndexes:new Map(rows.map((row,index)=>[row.id,index]))};
    return prior;
  };
}
/** Binary search in logical rows; no DOM traversal or rendered-row assumption. */
export function turnAtRow(turns:readonly TurnSummary[],rowIndex:number):string|undefined {
  let low=0,high=turns.length-1,result=-1;
  while(low<=high){const middle=(low+high)>>>1;if(turns[middle].rowIndex<=rowIndex){result=middle;low=middle+1;}else high=middle-1;}
  return result<0?undefined:turns[result].id;
}
export const MAX_RAIL_TURNS=33;
export function railWindow(length:number,index:number):{start:number;end:number} {
  const start=Math.max(0,Math.min(Math.max(0,length-MAX_RAIL_TURNS),index-Math.floor(MAX_RAIL_TURNS/2)));
  return {start,end:Math.min(length,start+MAX_RAIL_TURNS)};
}

/** Round 2 (item 10): what else a turn holds, for the rail. The reference app's minimap marks only user turns; Muster
 *  also marks, inside each turn, the agent's reply, work that failed and sub-agent runs, each with its own tick style,
 *  so you can see where the trouble was before you jump. Keyed by the turn's user row id, in transcript order. */
export type RailMarkKind='reply'|'failed'|'subagents';
export interface RailMark {id:string;kind:RailMarkKind;text:string}
const NO_MARKS:readonly RailMark[]=[];
export function summarizeRailMarks(rows:readonly TranscriptEntry[],previous?:ReadonlyMap<string,readonly RailMark[]>):ReadonlyMap<string,readonly RailMark[]> {
  const out=new Map<string,RailMark[]>();let turn:string|undefined,last:TranscriptEntry|undefined;
  for(const row of rows){
    if(row.kind==='user'){turn=row.id;last=row;continue;}
    if(!turn){last=row;continue;}
    const list=out.get(turn)??[];
    if(row.kind==='assistant'){
      // Consecutive replies read as one answer (#442): one mark for the run.
      if(last?.kind!=='assistant'&&row.text.trim())list.push({id:row.id,kind:'reply',text:preview(row.text,240)});
    } else if(row.kind==='activity'){
      const unique=[...new Map(row.items.map(item=>[item.id,item])).values()];
      const agents=unique.filter(item=>item.data?.type==='collabAgentToolCall').length;
      const failed=unique.filter(item=>item.status==='failed').length;
      if(agents)list.push({id:row.id,kind:'subagents',text:`Sub-agents · ${agents} ${agents===1?'update':'updates'}`});
      if(failed)list.push({id:`${row.id}:failed`,kind:'failed',text:`${failed} ${failed===1?'step':'steps'} failed`});
    }
    if(list.length)out.set(turn,list);
    last=row;
  }
  // Keep each turn's array when nothing in it changed, so a streamed token re-renders only the live turn's marks.
  if(previous)for(const [id,list] of out){const old=previous.get(id);if(old&&old.length===list.length&&old.every((mark,i)=>mark.id===list[i].id&&mark.kind===list[i].kind&&mark.text===list[i].text))out.set(id,old as RailMark[]);}
  return out;
}
export const railMarksOf=(marks:ReadonlyMap<string,readonly RailMark[]>|undefined,turnId:string):readonly RailMark[]=>marks?.get(turnId)??NO_MARKS;
/** A failed mark's id carries a suffix; the row it jumps to is the activity row. */
export const railMarkRow=(mark:RailMark):string=>mark.kind==='failed'?mark.id.slice(0,-':failed'.length):mark.id;

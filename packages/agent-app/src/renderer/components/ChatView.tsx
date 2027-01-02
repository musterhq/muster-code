import {attachmentsOf,type AttachmentChip} from '../agentFiles';
import {ProjectConversation,GroupReply,TeamFaces,LinkedThread} from './ProjectConversation';
import {AssistantProfile} from './AssistantHome';
import {InlineSession} from './ComputerPip';
import {followReplyPull} from '../chatLinks';
import { ArrowUp, BookOpen, ChevronDown, Check, FileText, Folder, X } from 'lucide-react';
import {CompareChip} from './CompareChip';
import { useVirtualizer } from '@tanstack/react-virtual';
import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {openChatMenu} from '../chatMenu';
import {requestRename} from '../menuActions';
import type { Chat, EditResendMode, TimelineItem } from '../../shared/protocol';
import {
  activeChat,
  getState,
  loadEarlierTimeline,
  openFile,
  retryTimeline,
  selectChat,
} from '../store';
import {invoke} from '../bridge';
import {editResend,forkChat,retryTarget,retryTurn,turnEnd} from '../messageActions';
import {useEventLoad} from '../orgHooks';
import {consumePendingJump,notifyError,notifySuccess} from '../store';
import { useChatHistory, useOlderHistory, useStoreSlice } from '../useStore';
import {findMentionSpans} from '../mentionChips';
import {resolveToolPath} from './toolPresentation';
import {tokenStyle} from '../agentIdentity';
import {captureAnchor,isAtBottom,recallPosition,rememberPosition,resolveAnchorIndex,type ReadingAnchor} from './chatContinuity';
import {boundaryReply,createTimelineProjection,findTranscriptMatches,joinTurns,summarizeOlderTurns,turnAtRow,type TranscriptMatch,type TurnSummary} from './timeline-navigation-model';
import {TimelineNavigation} from './TimelineNavigation';
import {ForkOrigin,MessageEditor,MessageMeta,type MessageActions} from './MessageMeta';
import {ImportOrigin,importedNotice} from './ImportConversations';
import {DelegationReportRow, DelegationRow} from './DelegationRows';
import './chat-continuity.css';
import {TurnChanges} from './TurnChanges';
import {useStoreSelector} from '../useStore';
import {useLatestTurnFiles} from '../reviewState';
import {EnvironmentFooter} from './EnvironmentFooter';
import { StatusDot } from './StatusDot';
import { ToolCard, TurnGallery } from './ToolCard';
import { GalleryCoverage } from './ImageGallery';
import { ActivityGroup } from './ActivityGroup';
import { activitySummary, viewedImages, type TranscriptEntry } from './activityGrouping';
import { MessageBody, localImagePath } from './MessageBody';
import {LiveAnnouncer,LiveTurnHeader,TurnHeader,WaitingTail,WorkingTail} from './TurnStatus';
import {wakeEvent} from './wakeEvent';
import {WakeEventRow} from './WakeEventRow';
import {useChatWaits,waitingLabel} from '../chatWaits';
import {ReasoningRow} from './ReasoningRow';
import {TurnFileChanges} from './TurnFileChanges';
import {LaterEditsContext,laterEdits} from '../turnFileChanges';
import {describeTurns,foldable,foldedRow,rowStart} from './turnStatusModel';
import {dividerLabel,dividerRows} from '../dayDividers';
import {modelChangeLabel,modelChangeRows,type RanWith} from '../modelMarkers';
import {attachmentPreview} from '../timelineBridge';
import {attachmentPdfThumbnail,isPdf} from '../pdfThumbnail';
import {openAttachment, openAttachmentOnKey} from '../attachmentOpen';

import {useDisclosure} from './useDisclosure';
import { Composer } from './Composer';
import { LocalServerCards } from './LocalServerCards';
import {RecoveryNotice} from './RecoveryNotice';
import {AreaBoundary} from './AreaBoundary';
import { PendingQuestion } from './PendingQuestion';
import { ApprovalCard } from './ApprovalCard';
import { CompactionRow, PlanCard, ReconnectingPill, displayStatus, planCardId } from './RunStates';
import { useStreamHealth } from './streamHealth';
import { NewChatScreen } from './NewChatScreen';
import { useNewChatDraft } from '../newChatDraft';

/** A sent attachment: click (or Enter/Space when focused) opens it in the resource pane, in its proper viewer. */
function Attachment({chatId,attachment}:{chatId:string;attachment:AttachmentChip}) {
  const image=attachment.kind==='image'||attachment.mime?.startsWith('image/');
  const [src,setSrc]=useState<string>();
  // USER-34: a PDF shows its first page instead of a generic file chip.
  const pdf=!image&&isPdf(attachment.name,attachment.mime);
  useEffect(()=>{if(!image&&!pdf)return;let live=true;(image?attachmentPreview(chatId,attachment.id):attachmentPdfThumbnail(chatId,attachment.id)).then(url=>{if(live)setSrc(url);},()=>{});return()=>{live=false;};},[chatId,attachment.id,image,pdf]);
  const open=()=>openAttachment(chatId,attachment);
  const onKeyDown=(event:React.KeyboardEvent)=>openAttachmentOnKey(event,open);
  return src
    ?<button type="button" className="msg-attachment-open" aria-label={`Open ${attachment.name}`} title={attachment.name} onClick={open} onKeyDown={onKeyDown}><img className={`msg-attachment-thumb${pdf?' is-pdf':''}`} src={src} alt={attachment.name}/></button>
    :<button type="button" className="msg-attachment-chip" aria-label={`Open ${attachment.name}`} title={attachment.name} onClick={open} onKeyDown={onKeyDown}><FileText size={12} aria-hidden="true"/><span>{attachment.name}</span></button>;
}
/** Estimated wrapped lines; collapsing is presentation only, copy and find use the full text. */
const USER_LINES=12;
const userLines=(text:string)=>{let lines=0;for(const line of text.split('\n')){lines+=Math.max(1,Math.ceil(line.length/72));if(lines>USER_LINES)break;}return lines;};
/**
 * F18: a picked @file/@folder chip is sent as plain "@path" text (nothing structural survives the
 * send) — recover it and render it as the same clickable chip the composer showed, opening the file
 * in the side pane instead of sitting there as dead text.
 */
function MentionText({chatId,text}:{chatId:string;text:string}) {
  const spans=useMemo(()=>{
    const {snapshot}=getState(),chat=snapshot?.chats.find(c=>c.id===chatId);
    const folders=snapshot?.folders??[];
    return findMentionSpans(text,raw=>resolveToolPath(raw,folders,chat?.folderId));
  },[chatId,text]);
  if(!spans.length)return <>{text}</>;
  const nodes:React.ReactNode[]=[];
  let at=0;
  spans.forEach((span,index)=>{
    if(span.start>at)nodes.push(text.slice(at,span.start));
    nodes.push(<button key={`${span.start}:${index}`} type="button" className="token-chip is-file mention-chip" style={tokenStyle('file',span.path)} title={`${span.path} — Open in the side pane`} onClick={()=>void openFile(span.folderId,span.path)}>{text.slice(span.start,span.end)}</button>);
    at=span.end;
  });
  if(at<text.length)nodes.push(text.slice(at));
  return <>{nodes}</>;
}
function UserMessage({item,reveal}:{item:TimelineItem;reveal:boolean}) {
  const long=useMemo(()=>userLines(item.text)>USER_LINES,[item.text]);
  const [expanded,setExpanded]=useDisclosure('user:'+item.id);
  useEffect(()=>{if(reveal&&long&&!expanded)setExpanded(true);},[reveal]);
  const attachments=attachmentsOf(item);
  return <>
    {attachments.length>0&&<div className="msg-attachments" aria-label="Attachments">{attachments.map(attachment=><Attachment key={attachment.id} chatId={item.chatId} attachment={attachment}/>)}</div>}
    <div className={`msg msg-user${long&&!expanded?' is-clamped':''}`}>
      <div className="msg-text" dir="auto"><MentionText chatId={item.chatId} text={item.text}/></div>
      {long&&<button type="button" className="msg-user-more" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>{expanded?'Show less':'Show more'}</button>}
    </div>
  </>;
}

interface TurnHeaderProps {durationMs:number|null;open:boolean;onToggle:()=>void;summary?:string;failed?:number}
/** A live turn's header: "Working for …" since its user message. */
interface LiveTurnProps {live:string}
interface EditingProps {onSubmit:(text:string,mode:EditResendMode,restoreFiles?:Array<{path:string;afterHash:string}>)=>Promise<boolean>;onCancel:()=>void}
function TimelineCardImpl({ item, nextAt, reveal, turn, tail=false, actions, editing, plan=false, meta=true, gallery }: { gallery?:readonly string[]; item: TranscriptEntry; nextAt?:string; reveal?:string; turn?:TurnHeaderProps|LiveTurnProps; tail?:boolean; actions?:MessageActions; editing?:EditingProps; plan?:boolean; meta?:boolean }): React.ReactElement {
  switch (item.kind) {
    case 'activity': return <ActivityGroup items={item.items} prior={item.prior} agents={item.agents} reveal={reveal} live={tail}/>;
    case 'user':
      // #44: a child's report that woke this chat is a notice, not the user's words.
      if (item.data?.kind === 'delegation-report') return <div className="delegation-report-turn"><DelegationReportRow item={item}/>{turn&&('live' in turn?<LiveTurnHeader since={turn.live}/>:<TurnHeader {...turn}/>)}</div>;
      // #1354, #1371: Muster's own report (background work ended, checks, messages that woke the chat) is an event row, not the user's words.
      {const wake=wakeEvent(item);if(wake)return <div className="delegation-report-turn"><WakeEventRow item={item} event={wake}/>{turn&&('live' in turn?<LiveTurnHeader since={turn.live}/>:<TurnHeader {...turn}/>)}</div>;}
      return (
        <div className="user-message-row">
        {editing?<MessageEditor text={item.text} loadOptions={()=>invoke('chat.editOptions',{id:item.chatId,itemId:item.id})} loadRestore={()=>invoke('chat.editRestorePreview',{id:item.chatId,itemId:item.id})} onSubmit={editing.onSubmit} onCancel={editing.onCancel}/>
          :<><UserMessage item={item} reveal={reveal===item.id}/><MessageMeta text={item.text} createdAt={item.createdAt} label="Copy message" actions={actions}/>
          {typeof item.data?.groupRequestId==='string'&&<LinkedThread requestId={item.data.groupRequestId}/>}</>}
        {turn&&('live' in turn?<LiveTurnHeader since={turn.live}/>:<TurnHeader {...turn}/>)}</div>
      );
    case 'assistant': {
      if (plan) return <PlanCard item={item}/>;
      const content = (
        <div className="msg msg-assistant">
          {typeof item.data?.groupProblem==='string'&&<p className="group-blocker" role="status">{item.data.groupProblem}</p>}
          <MessageBody text={item.text} animate linkFiles reports chatId={item.chatId} itemId={item.id} />
          {gallery&&<TurnGallery chatId={item.chatId} paths={gallery}/>}
          {meta&&<MessageMeta text={item.text} createdAt={item.createdAt} label="Copy response" actions={actions}/>}
        </div>
      );
      if(typeof item.data?.agentName==='string'&&typeof item.data.sourceChatId==='string'){
        return <GroupReply taskId={typeof item.data.taskId==='string'?item.data.taskId:undefined} name={item.data.agentName} memberId={typeof item.data.agentMemberId==='string'?item.data.agentMemberId:undefined} run={item.data.sourceChatId}>{content}</GroupReply>;
      }
      return content;
    }
    case 'reasoning': return <ReasoningRow item={item} nextAt={nextAt} reveal={reveal===item.id}/>;
    case 'tool': return <ToolCard item={item} reveal={reveal===item.id}/>;
    case 'approval': return <ApprovalCard item={item}/>;
    case 'question': return <PendingQuestion item={item} />;
    case 'notice':
      if (item.data?.kind === 'compaction') return <CompactionRow item={item}/>;
      if (item.data?.kind === 'delegated-task' || item.data?.kind === 'delegated-from') return <DelegationRow item={item}/>;
      if (item.data?.kind === 'context-sources') return <ContextSourcesRow item={item}/>;
      return <div className="timeline-notice">{item.text}</div>;
  }
}

/** #1356: the context a run used (recalled notes, directives, project context), as one row of the turn's work log. */
function ContextSourcesRow({item}:{item:TimelineItem}):React.ReactElement {
  const sources=Array.isArray(item.data?.sources)?item.data.sources.filter((source):source is string=>typeof source==='string'):[];
  const subject=sources.length?sources.join(', '):item.text.replace(/^Context from\s*/,'');
  const texts=Array.isArray(item.data?.texts)?item.data.texts.filter((text):text is string=>typeof text==='string'):[];
  return <div className="tool-row-card kind-context context-sources-row" data-testid="context-sources-row" title={texts.length?texts.join('\n'):undefined}>
    <div className="tool-row-head">
      <span className="tool-glyph" aria-hidden="true"><BookOpen size={15} strokeWidth={1.6}/></span>
      <span className="tool-row-text"><span className="tool-row-state">Context from</span> <span className="tool-row-subject">{subject}</span></span>
    </div>
  </div>;
}

/** Row callbacks are rebuilt every render but only close over ids that are part of the row; compare what they expose. */
const sameKeys=(a?:object,b?:object)=>a===b||(!!a&&!!b&&Object.keys(a).join()===Object.keys(b).join());
const sameTurn=(a?:TurnHeaderProps|LiveTurnProps,b?:TurnHeaderProps|LiveTurnProps)=>a===b||(!!a&&!!b&&('live' in a?'live' in b&&a.live===b.live:!('live' in b)&&a.durationMs===b.durationMs&&a.open===b.open&&a.summary===b.summary&&a.failed===b.failed));
type TimelineCardProps=Parameters<typeof TimelineCardImpl>[0];
const sameCard=(a:TimelineCardProps,b:TimelineCardProps)=>a.item===b.item&&a.nextAt===b.nextAt&&a.reveal===b.reveal&&a.tail===b.tail&&a.plan===b.plan&&a.meta===b.meta&&a.gallery===b.gallery&&sameKeys(a.actions,b.actions)&&!a.editing===!b.editing&&sameTurn(a.turn,b.turn);
/** Finished rows skip re-rendering while the tail streams. */
const TimelineCard=React.memo(TimelineCardImpl,sameCard);
/** #1262: a row's error boundary and gallery coverage skip with its card, so a streamed chunk renders only the row that grew. */
const TimelineRow=React.memo(function TimelineRow({coverage,...card}:TimelineCardProps&{coverage:ReadonlySet<string>}){
  return <AreaBoundary area="this message" scope="item" resetKey={card.item}><GalleryCoverage.Provider value={coverage}><TimelineCard {...card}/></GalleryCoverage.Provider></AreaBoundary>;
},(a,b)=>a.coverage===b.coverage&&sameCard(a,b));

const turnDisclosures=new Map<string,boolean>();
function rememberTurn(id:string,open:boolean){turnDisclosures.delete(id);turnDisclosures.set(id,open);if(turnDisclosures.size>300)turnDisclosures.delete(turnDisclosures.keys().next().value!);}
/** Case-insensitive hits inside rendered text nodes; a hit split across elements is not marked. */
export function textRanges(root:Node,needle:string,limit=400):Range[] {
  const ranges:Range[]=[];
  const walk=(node:Node)=>{
    if(ranges.length>=limit)return;
    if(node.nodeType===3){const text=(node.nodeValue??'').toLocaleLowerCase();for(let at=text.indexOf(needle);at>=0&&ranges.length<limit;at=text.indexOf(needle,at+needle.length)){const range=document.createRange();range.setStart(node,at);range.setEnd(node,at+needle.length);ranges.push(range);}return;}
    for(let child=node.firstChild;child;child=child.nextSibling)walk(child);
  };
  walk(root);return ranges;
}
type HighlightRegistry={set(name:string,value:unknown):void;delete(name:string):void};
const highlightApi=()=>{const css=(globalThis as {CSS?:{highlights?:HighlightRegistry}}).CSS,Ctor=(globalThis as {Highlight?:new(...ranges:Range[])=>unknown}).Highlight;return css?.highlights&&Ctor?{registry:css.highlights,Ctor}:null;};

/** Images a turn names, in order: the ones its tool rows viewed and the local pictures its replies embed. Cached per row so a
 *  streamed token only re-reads the row that grew. */
const MARKDOWN_IMAGE=/!\[[^\]]*\]\(\s*<?([^)\s>]+)>?[^)]*\)/g;
const scanned=new WeakMap<object,{size:number;paths:string[]}>();
/** "Today 0:52" above a message that opens the chat or resumes it after a pause. */
const DayDivider=React.memo(function DayDivider({at}:{at:number}){
  const {day,time}=dividerLabel(at);
  return <div className="day-divider" role="separator" aria-label={`${day} ${time}`}><time dateTime={new Date(at).toISOString()}><b>{day}</b> {time}</time></div>;
});

/** #401: "Switched to GPT-5.5 · high effort" above the message whose turn ran another model or effort. */
const ModelDivider=React.memo(function ModelDivider({ran}:{ran:RanWith}){
  const providers=useStoreSelector(state=>state.providers.value);
  const label=modelChangeLabel(ran,providers??[]);
  return <div className="day-divider model-divider" role="separator" aria-label={label} data-testid="model-divider">{label}</div>;
});

function rowImages(row:TranscriptEntry):string[] {
  if(row.kind!=='activity'&&row.kind!=='assistant')return [];
  const size=row.kind==='activity'?row.items.length+row.items.reduce((n,item)=>n+(item.status==='completed'?1:0),0):row.text.length,hit=scanned.get(row);
  if(hit&&hit.size===size)return hit.paths;
  const paths=row.kind==='activity'?viewedImages(row.items):[...row.text.matchAll(MARKDOWN_IMAGE)].flatMap(match=>{const path=localImagePath(match[1]);return path?[path]:[];});
  scanned.set(row,{size,paths});return paths;
}
interface TurnGalleryModel {key:string;paths:string[];covered:ReadonlySet<string>}
const NO_COVERAGE:ReadonlySet<string>=new Set();
const TAIL_HEIGHT=40;
/** Start the next page up this far before the reader reaches the top, so it is usually there in time. */
const EARLIER_PRELOAD_PX=800;
type EarlierState='more'|'loading'|'error';

export function Timeline({ items, chatId, onScrolled, running, waiting, planMode=false, earlier, onEarlier, olderTurns }: { items: TimelineItem[]; chatId:string; onScrolled?: (scrolled:boolean)=>void; running?:boolean; planMode?:boolean;
  /** #1371: after the turn ended, what the chat still waits on ("Waiting on sleep 45") and since when; the working row shows it. */
  waiting?: {label:string;since:string};
  /** #1245: the turns above a long chat's loaded page, so the turn list still lists the whole chat. */
  olderTurns?: readonly TurnSummary[];
  /** A long chat holds only its latest rows: older ones exist ('more'), are loading, or failed to load. */
  earlier?: EarlierState;
  /** Load the next page up, or (`all`) every older row: Find and jumps need the whole history. */
  onEarlier?: (all?:boolean)=>Promise<boolean> }): React.ReactElement {
  const project=useMemo(()=>createTimelineProjection(),[]);
  const {rows,turns:loadedTurns,rowIndexes}=useMemo(()=>project(items),[items,project]);
  const olderReply=useMemo(()=>boundaryReply(olderTurns,rows),[olderTurns,rows]);
  const turns=useMemo(()=>joinTurns(olderTurns,loadedTurns,olderReply),[olderTurns,loadedTurns,olderReply]);
  const dividers=useMemo(()=>dividerRows(rows),[rows]);
  const modelMarks=useMemo(()=>modelChangeRows(rows),[rows]);
  const live=running??items.some(item=>item.status==='running');
  // #1354: "Starting <provider>" names the chat's provider until its first event arrives.
  const providerId=useStoreSelector(state=>state.snapshot?.chats.find(c=>c.id===chatId)?.providerId??undefined);
  const providerName=useStoreSelector(state=>state.providers.value?.find(p=>p.id===providerId)?.name);
  const startingProvider=useMemo(()=>providerId&&providerName?{id:providerId,name:providerName}:undefined,[providerId,providerName]);
  // Plan mode: the settled final answer of the latest turn is the plan.
  const planId=useMemo(()=>planCardId(items,planMode,live),[items,planMode,live]);
  // Only a turn's last reply carries the copy/time/actions row (as Codex does); interim replies sit close together.
  const finalReplies=useMemo(()=>{const last=new Set<string>();let candidate:string|undefined;
    for(const row of rows){if(row.kind==='user'){if(candidate)last.add(candidate);candidate=undefined;}else if(row.kind==='assistant')candidate=row.id;}
    if(candidate)last.add(candidate);return last;},[rows]);
  const turnModel=useMemo(()=>describeTurns(rows,live),[rows,live]);
  // Every edit row's later history over the whole chat (not just the mounted rows), so each opens whole.
  const editHistory=useMemo(()=>laterEdits(items),[items]);
  // Per turn: its tool items, a Codex summary for the folded header, and whether it edited files.
  const turnWork=useMemo(()=>{
    const map=new Map<string,{items:TimelineItem[];summary:string;failed:number;edits:boolean}>();
    for(const [id,info] of turnModel.turns){
      const items:TimelineItem[]=[];for(let index=info.row+1;index<=info.end;index++){const row=rows[index];if(row?.kind==='activity')items.push(...row.items);}
      const summary=items.length?activitySummary(items):undefined;
      map.set(id,{items,summary:summary?.detail??'',failed:summary?.failed??0,edits:items.some(item=>item.data?.type==='fileChange')});
    }
    return map;
  },[rows,turnModel]);
  // One gallery per turn that viewed or embedded two or more images, shown under its last reply. Entries keep their identity while
  // their images are unchanged, so a streamed token never re-renders the gallery.
  const galleryMemo=useRef(new Map<string,TurnGalleryModel>());
  const galleries=useMemo(()=>{
    const next=new Map<string,TurnGalleryModel&{reply:string}>();
    for(const [id,info] of turnModel.turns){
      let reply:string|undefined;const paths:string[]=[];
      for(let index=info.row+1;index<=info.end;index++){const row=rows[index];if(row.kind==='assistant')reply=row.id;for(const path of rowImages(row))if(!paths.includes(path))paths.push(path);}
      if(!reply||paths.length<2)continue;
      const key=reply+'\0'+paths.join('\0'),old=galleryMemo.current.get(id);
      next.set(id,old?.key===key?Object.assign(old,{reply}):{key,paths,covered:new Set(paths),reply});
    }
    galleryMemo.current=next;return next;
  },[rows,turnModel]);
  const galleryByReply=useMemo(()=>new Map([...galleries.values()].map(model=>[model.reply,model])),[galleries]);
  // Files Git saw the latest turn change: a shell-editing model leaves no fileChange item, so the transcript's Edited rows follow Git too.
  const gitTurnFiles=useLatestTurnFiles(chatId,useStoreSelector(state=>state.snapshot?.chats.find(c=>c.id===chatId)?.folderId??undefined),running?'running':'idle')?.files.length??0;
  const turnEnds=useMemo(()=>new Map([...turnModel.turns.values()].map(info=>[info.end,info.id])),[turnModel]);
  const retryId=useMemo(()=>retryTarget(items,live),[items,live]);
  const [editingId,setEditingId]=useState<string>();
  const itemsRef=useRef(items);itemsRef.current=items;
  // A chat made by Work locally belongs to a server task: its messages can be posted there as a decision (visible, as you, "via Muster · local").
  const leases=useEventLoad(e=>e.type==='checkoutChanged',()=>invoke('checkout.leases',{}).then(r=>r.leases).catch(()=>[]),[chatId]);
  const linked=(leases.data??[]).find(l=>l.state==='checked_out'&&l.chatId===chatId);
  const decide=(row:TimelineItem|TranscriptEntry)=>linked&&'text' in row?{onDecision:async()=>{try{await invoke('checkout.decision',{taskId:linked.taskId,text:row.text});notifySuccess(`Posted to ${linked.key} as a decision, as you (via Muster · local).`);}catch(error){notifyError(error);}}}:{};
  const actionsFor=(row:TranscriptEntry):MessageActions|undefined=>row.kind==='user'?{
    onEdit:()=>setEditingId(row.id),
    onFork:()=>forkChat(chatId,turnEnd(itemsRef.current,row.id)),
    ...(retryId===row.id?{onRetry:()=>retryTurn(chatId,row.id)}:{}),
    ...decide(row),
  }:row.kind==='assistant'?{onFork:()=>forkChat(chatId,row.id),...(retryId===row.id?{onRetry:()=>retryTurn(chatId,row.id)}:{}),...decide(row)}:undefined;
  const editingFor=(row:TranscriptEntry):EditingProps|undefined=>row.kind==='user'&&row.id===editingId?{
    onCancel:()=>setEditingId(undefined),
    onSubmit:async(text,mode,restoreFiles)=>{const sent=await editResend(chatId,row.id,text,mode,restoreFiles);if(sent)setEditingId(undefined);return sent;},
  }:undefined;
  const [turnOpen,setTurnOpen]=useState<Record<string,boolean>>({});
  // #1354: a finished turn folds quietly into "Worked for 7s ›", the latest one too, unless the reader opened it.
  const isTurnOpen=(id:string)=>turnOpen[id]??turnDisclosures.get(id)??false;
  const setTurn=useCallback((id:string,open:boolean)=>{rememberTurn(id,open);setTurnOpen(prev=>prev[id]===open?prev:{...prev,[id]:open});},[]);
  const folded=(index:number)=>{const row=rows[index];if(!foldable(row))return false;const turn=turnModel.turns.get(turnModel.rowTurn[index]??'');return foldedRow(row,turn,!!turn&&isTurnOpen(turn.id));};
  const foldedRef=useRef(folded);foldedRef.current=folded;
  const rowsRef=useRef(rows);rowsRef.current=rows;
  const turnsRef=useRef(turns);turnsRef.current=turns;
  const rowTurnRef=useRef(turnModel.rowTurn);rowTurnRef.current=turnModel.rowTurn;
  const rowIndexesRef=useRef(rowIndexes);rowIndexesRef.current=rowIndexes;
  const scrollRef = useRef<HTMLDivElement>(null);
  const saved=useRef(recallPosition(chatId));
  const atBottom = useRef(!saved.current);
  const restoring=useRef(Boolean(saved.current));
  const scrolledState=useRef(false);
  const [away,setAway]=useState(Boolean(saved.current));
  const [unread,setUnread]=useState(false);
  const [currentTurn,setCurrentTurn]=useState<string|undefined>(turns.at(-1)?.id);
  const [searchQuery,setSearchQuery]=useState('');
  const [searchIndex,setSearchIndex]=useState(-1);
  const searchOrigin=useRef(false);
  const searchMatches=useMemo(()=>findTranscriptMatches(rows,searchQuery),[rows,searchQuery]);
  const activeMatch:TranscriptMatch|undefined=searchIndex>=0?searchMatches[searchIndex]:undefined;
  useEffect(()=>{setSearchIndex(-1);if(!searchQuery.trim())searchOrigin.current=false;},[searchQuery]);
  // Find covers the whole conversation: the first search in a long chat brings in the rows not loaded yet.
  const earlierRef=useRef(earlier);earlierRef.current=earlier;
  const onEarlierRef=useRef(onEarlier);onEarlierRef.current=onEarlier;
  const searching=searchQuery.trim().length>0;
  useEffect(()=>{if(searching&&earlier==='more')void onEarlierRef.current?.(true);},[searching,earlier]);
  const [backCount,setBackCount]=useState(0),[navigationNotice,setNavigationNotice]=useState('');
  const backPositions=useRef<ReadingAnchor[]>([]);
  const navigationFrame=useRef<number|undefined>(undefined);
  // The newest row alone: older pages added above the reader are not new activity.
  const revision=`${items.at(-1)?.id}:${items.at(-1)?.status}:${items.at(-1)?.text.length}`;
  const lastRevision=useRef(revision);
  const waitingRow=!live&&waiting?waiting:undefined;
  const tail=live||waitingRow?TAIL_HEIGHT:0;
  // #1354: a row that grows (a disclosure opening, output arriving) moves the rows under it in the same frame. The library
  // re-renders on React's schedule, so an opened row could paint over the reply below it until React got to it; the rows'
  // offsets and the list height are written straight away (React writes the same values when it renders).
  const innerRef=useRef<HTMLDivElement>(null);
  const placeRows=(instance:{getVirtualItems():{key:React.Key;start:number}[];getTotalSize():number;elementsCache:Map<React.Key,HTMLElement>})=>{
    const inner=innerRef.current;if(!inner)return;
    const total=instance.getTotalSize();inner.style.height=`${total}px`;
    for(const item of instance.getVirtualItems()){const node=instance.elementsCache.get(item.key);if(node)node.style.transform=`translateY(${item.start}px)`;}
    const tailRow=inner.querySelector<HTMLElement>(':scope > .timeline-tail');if(tailRow)tailRow.style.transform=`translateY(${total-TAIL_HEIGHT}px)`;
  };
  const virtualizer = useVirtualizer({
    onChange:instance=>placeRows(instance as never),
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    // Folded rows measure 0; estimating them so keeps long folded histories from inflating the scrollbar.
    estimateSize: (index) => foldedRef.current(index)?0:72,
    overscan: 8,
    paddingEnd: tail,
    scrollPaddingEnd: tail,
    getItemKey: (index) => rows[index].id,
  });
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange=(item,_delta,instance)=>!atBottom.current&&item.start<(instance.scrollOffset??0);
  const totalSize = virtualizer.getTotalSize();
  const saveReadingPosition=useCallback(()=>{
    const el=scrollRef.current;if(!el)return;
    const anchor=captureAnchor(virtualizer.getVirtualItems(),el.scrollTop);
    if(anchor){backPositions.current=[...backPositions.current.slice(-19),anchor];setBackCount(backPositions.current.length);}
  },[virtualizer]);
  const updateCurrentTurn=useCallback(()=>{
    const el=scrollRef.current;if(!el)return;
    const anchor=captureAnchor(virtualizer.getVirtualItems(),el.scrollTop);
    const row=anchor?rowIndexesRef.current.get(anchor.itemId):undefined;
    if(row!==undefined)setCurrentTurn(turnAtRow(turnsRef.current,row));
  },[virtualizer]);
  const goToAnchor=useCallback((anchor:ReadingAnchor,smooth=false,after?:()=>void)=>{
    const index=rowIndexesRef.current.get(anchor.itemId);
    if(index===undefined){setNavigationNotice('That reading position is no longer in the loaded conversation.');return;}
    if(navigationFrame.current!==undefined)cancelAnimationFrame(navigationFrame.current);
    restoring.current=true;atBottom.current=false;setAway(true);setNavigationNotice('');
    setCurrentTurn(turnAtRow(turnsRef.current,index));rememberPosition(chatId,anchor);
    virtualizer.scrollToIndex(index,{align:'start',behavior:'auto'});
    navigationFrame.current=requestAnimationFrame(()=>{
      const offset=virtualizer.getOffsetForIndex(index,'start')?.[0];
      if(offset!=null)virtualizer.scrollToOffset(Math.max(0,offset+anchor.offset),{behavior:smooth?'smooth':'auto'});
      navigationFrame.current=requestAnimationFrame(()=>{navigationFrame.current=undefined;restoring.current=false;updateCurrentTurn();after?.();});
    });
  },[chatId,virtualizer,updateCurrentTurn]);
  // A turn above the loaded page brings in the rest of the history first, then opens there.
  const pendingTurn=useRef<string|undefined>(undefined);
  const jumpToTurn=useCallback((id:string)=>{
    if(!rowIndexesRef.current.has(id)){if(earlierRef.current==='more'||earlierRef.current==='error'){pendingTurn.current=id;void onEarlierRef.current?.(true);}return;}
    pendingTurn.current=undefined;saveReadingPosition();goToAnchor({itemId:id,offset:0});
  },[saveReadingPosition,goToAnchor]);
  useEffect(()=>{const id=pendingTurn.current;if(id&&rowIndexes.has(id)){pendingTurn.current=undefined;saveReadingPosition();goToAnchor({itemId:id,offset:0});}},[rowIndexes,saveReadingPosition,goToAnchor]);
  // Find: CSS Custom Highlight ranges over rendered text. No DOM is mutated, so
  // React-owned and streaming Markdown nodes stay intact.
  const highlight=useRef<()=>Range|undefined>(()=>undefined);
  const needle=searchQuery.trim().toLocaleLowerCase();
  highlight.current=()=>{
    const api=highlightApi(),root=scrollRef.current;if(!api||!root)return;
    if(!needle){api.registry.delete('chat-find');api.registry.delete('chat-find-active');return;}
    const all:Range[]=[];let current:Range|undefined;
    for(const row of Array.from(root.querySelectorAll<HTMLElement>('.timeline-row[data-index]'))){
      const ranges=textRanges(row,needle);all.push(...ranges);
      if(activeMatch&&Number(row.dataset.index)===activeMatch.rowIndex&&ranges.length)current=ranges[Math.min(activeMatch.occurrence,ranges.length-1)];
    }
    api.registry.set('chat-find',new api.Ctor(...all));api.registry.set('chat-find-active',new api.Ctor(...(current?[current]:[])));
    return current;
  };
  useEffect(()=>{
    const root=scrollRef.current;if(!root||!highlightApi())return;
    let frame:number|undefined;
    const run=()=>{frame=undefined;highlight.current();};run();
    if(!needle)return;
    const observer=typeof MutationObserver==='function'?new MutationObserver(()=>{if(frame===undefined)frame=requestAnimationFrame(run);}):null;
    observer?.observe(root,{childList:true,subtree:true,characterData:true});
    return()=>{observer?.disconnect();if(frame!==undefined)cancelAnimationFrame(frame);};
  },[needle,activeMatch]);
  useEffect(()=>()=>{const api=highlightApi();api?.registry.delete('chat-find');api?.registry.delete('chat-find-active');},[]);
  const stepSearch=useCallback((direction:1|-1)=>{
    if(!searchMatches.length)return;
    if(!searchOrigin.current){saveReadingPosition();searchOrigin.current=true;}
    const next=searchIndex<0?(direction>0?0:searchMatches.length-1):(searchIndex+direction+searchMatches.length)%searchMatches.length;
    setSearchIndex(next);const match=searchMatches[next];
    const turn=rowTurnRef.current[match.rowIndex];if(turn&&foldable(rowsRef.current[match.rowIndex]))setTurn(turn,true);
    goToAnchor({itemId:rowsRef.current[match.rowIndex].id,offset:-8},true,()=>{
      // A hit deep inside a long row: bring the marked text itself into view.
      const range=highlight.current(),el=scrollRef.current;if(!range||!el||typeof range.getBoundingClientRect!=='function')return;
      const box=range.getBoundingClientRect(),view=el.getBoundingClientRect();
      if(box.bottom>view.bottom-24||box.top<view.top)el.scrollTop+=box.top-view.top-view.height/3;
    });
  },[searchMatches,searchIndex,saveReadingPosition,goToAnchor,setTurn]);
  const jumpBack=useCallback(()=>{const anchor=backPositions.current.pop();setBackCount(backPositions.current.length);if(anchor)goToAnchor(anchor);},[goToAnchor]);
  const jumpToLatest=useCallback(()=>{
    if(!atBottom.current)saveReadingPosition();
    if(navigationFrame.current!==undefined)cancelAnimationFrame(navigationFrame.current);
    navigationFrame.current=undefined;restoring.current=false;atBottom.current=true;setAway(false);setUnread(false);setNavigationNotice('');
    rememberPosition(chatId,null);setCurrentTurn(turnsRef.current.at(-1)?.id);
    if(rowsRef.current.length)virtualizer.scrollToIndex(rowsRef.current.length-1,{align:'end',behavior:'auto'});
  },[chatId,virtualizer,saveReadingPosition]);
  useEffect(()=>()=>{if(navigationFrame.current!==undefined)cancelAnimationFrame(navigationFrame.current);},[]);
  // Wait for both the replica and the virtual row. A one-off DOM event can arrive
  // before either exists; focusing the row (not Approve) keeps Enter harmless.
  const jump=useStoreSelector(state=>state.pendingJump?.chatId===chatId?state.pendingJump:undefined);
  const targetIndex=jump?rowIndexes.get(jump.itemId):undefined;
  const target=targetIndex===undefined?undefined:rows[targetIndex];
  const actionable=target&&(target.kind==='approval'||target.kind==='question')&&target.status==='pending';
  // A jump to a row older than the loaded page brings in the rest of the history first.
  useEffect(()=>{if(jump&&targetIndex===undefined&&earlier==='more')void onEarlierRef.current?.(true);},[jump,targetIndex,earlier]);
  useLayoutEffect(()=>{
    if(!jump||!actionable)return;
    saved.current=null;
    saveReadingPosition();
    goToAnchor({itemId:jump.itemId,offset:0});
  },[jump,actionable,targetIndex,saveReadingPosition,goToAnchor]);
  useLayoutEffect(()=>{
    if(!jump||!actionable)return;
    const node=scrollRef.current?.querySelector<HTMLElement>(`.timeline-row[data-index="${targetIndex}"]`);
    if(node?.dataset.itemId===jump.itemId && consumePendingJump(jump))node.focus({preventScroll:true});
  });
  useLayoutEffect(()=>{
    const anchor=saved.current;
    if(!anchor)return;
    const index=resolveAnchorIndex(anchor,rows);
    if(index<0){restoring.current=false;atBottom.current=true;setAway(false);saved.current=null;return;}
    virtualizer.scrollToIndex(index,{align:'start'});
    const frame=requestAnimationFrame(()=>{
      const offset=virtualizer.getOffsetForIndex(index,'start')?.[0];
      if(offset!=null)virtualizer.scrollToOffset(Math.max(0,offset+anchor.offset));
      restoring.current=false;
      updateCurrentTurn();
    });
    saved.current=null;
    return()=>cancelAnimationFrame(frame);
  },[chatId,virtualizer]);
  useEffect(()=>{if(revision!==lastRevision.current&&!atBottom.current)setUnread(true);lastRevision.current=revision;},[revision]);

  // Older pages load silently: near the top, ask for the next one. The row the reader was looking at stays where it
  // was on screen while rows are added above it. A failed page shows the usual error notice; scrolling again retries.
  const pageAnchor=useRef<ReadingAnchor|null>(null);
  // The first frames after opening scroll the view to its end; only a reader's own scroll asks for older rows.
  const settled=useRef(false);
  useEffect(()=>{let frame=requestAnimationFrame(()=>{frame=requestAnimationFrame(()=>{settled.current=true;});});return()=>cancelAnimationFrame(frame);},[]);
  const requestEarlier=useCallback(()=>{
    const el=scrollRef.current,state=earlierRef.current;
    if(!el||!state||state==='loading'||!onEarlierRef.current)return;
    pageAnchor.current=atBottom.current?null:captureAnchor(virtualizer.getVirtualItems(),el.scrollTop);
    void onEarlierRef.current();
  },[virtualizer]);
  const firstRow=rows[0]?.id;
  useLayoutEffect(()=>{
    const anchor=pageAnchor.current;pageAnchor.current=null;
    if(!anchor||atBottom.current)return;
    const index=rowIndexesRef.current.get(anchor.itemId);
    if(index===undefined)return;
    const offset=virtualizer.getOffsetForIndex(index,'start')?.[0];
    if(offset!=null){restoring.current=true;virtualizer.scrollToOffset(Math.max(0,offset+anchor.offset));restoring.current=false;}
  },[firstRow,virtualizer]);
  // A short first page that does not fill the view: keep loading until it does (or the history ends).
  useEffect(()=>{
    const el=scrollRef.current;
    if(el&&earlier==='more'&&el.scrollHeight<=el.clientHeight+EARLIER_PRELOAD_PX&&el.scrollTop<EARLIER_PRELOAD_PX)requestEarlier();
  },[earlier,totalSize,requestEarlier]);

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    if(restoring.current)return;
    const scrolled=el.scrollTop>4;
    if(scrolled!==scrolledState.current){scrolledState.current=scrolled;onScrolled?.(scrolled);}
    atBottom.current = isAtBottom(el.scrollTop,el.scrollHeight,el.clientHeight);
    setAway(!atBottom.current);
    if(atBottom.current)setUnread(false);
    updateCurrentTurn();
    rememberPosition(chatId,atBottom.current?null:captureAnchor(virtualizer.getVirtualItems(),el.scrollTop));
    if(settled.current&&(earlierRef.current==='more'||earlierRef.current==='error')&&el.scrollTop<EARLIER_PRELOAD_PX)requestEarlier();
  }, [chatId,virtualizer,updateCurrentTurn,onScrolled,requestEarlier]);

  // Follow the tail only while the reader is at the bottom; a reader scrolled
  // up keeps their anchor as new items stream in. scrollPaddingEnd keeps the
  // live "Working for" tail in view.
  // #1262: an offset past the end lands on the bottom with one height read. scrollToIndex(last,'end') re-read the window's height
  // from its frame loop until the target held still, several forced layouts for each streamed chunk.
  useLayoutEffect(() => {
    if (atBottom.current && rows.length > 0) {
      virtualizer.scrollToOffset(Number.MAX_SAFE_INTEGER);
      setCurrentTurn(turnsRef.current.at(-1)?.id);
    }
  }, [rows.length, totalSize, virtualizer]);

  /** A reply straight after another reply of the same turn, with nothing visible between them. */
  const continuesReply=(index:number):boolean=>{
    if(folded(index)||rows[index]?.kind!=='assistant')return false;
    let before=index-1;while(before>=0&&folded(before))before--;
    return before>=0&&rows[before].kind==='assistant'&&turnModel.rowTurn[before]===turnModel.rowTurn[index]&&!turnEnds.get(before);
  };
  return (
    <div className={`timeline-shell${turns.length?' timeline-with-navigation':''}`}>
    <TimelineNavigation turns={turns} currentId={currentTurn} canGoBack={backCount>0} onTurn={jumpToTurn} onBack={jumpBack} onLatest={jumpToLatest} searchQuery={searchQuery} onSearch={setSearchQuery} searchCount={searchMatches.length} searchIndex={searchIndex} onSearchStep={stepSearch}/>
    <LaterEditsContext.Provider value={editHistory}><div className="timeline" ref={scrollRef} onScroll={onScroll}>
      <div
        ref={innerRef}
        className="timeline-inner"
        style={{ height: totalSize }}
      >
        {virtualizer.getVirtualItems().map((v) => {
          const row=rows[v.index],hidden=folded(v.index),info=row.kind==='user'?turnModel.turns.get(row.id):undefined;
          // A reply straight after another reply of the same turn (nothing visible between) sits at the paragraph gap.
          const continues=continuesReply(v.index);
          // ...and the reply above it gives up its bottom spacing, so the two meet at exactly one paragraph gap.
          let after=v.index+1;while(after<rows.length&&folded(after))after++;
          const continued=!hidden&&after<rows.length&&continuesReply(after);
          return <div
            key={v.key}
            data-index={v.index}
            data-item-id={row.id}
            tabIndex={row.kind==='approval'||row.kind==='question'?-1:undefined}
            ref={virtualizer.measureElement}
            className={hidden?'timeline-row is-folded':`timeline-row${continues?' is-reply-continuation':''}${continued?' has-reply-continuation':''}`}
            data-kind={row.kind}
            style={{ transform: `translateY(${v.start}px)` }}
          >
            {!hidden&&dividers.has(v.index)&&<DayDivider at={dividers.get(v.index)!}/>}
            {!hidden&&modelMarks.has(v.index)&&<ModelDivider ran={modelMarks.get(v.index)!}/>}
            {!hidden&&<TimelineRow coverage={galleries.get(turnModel.rowTurn[v.index]??'')?.covered??NO_COVERAGE} gallery={galleryByReply.get(row.id)?.paths} item={row} meta={row.kind!=='assistant'||finalReplies.has(row.id)} plan={row.kind==='assistant'&&row.id===planId} actions={actionsFor(row)} editing={editingFor(row)} tail={live&&v.index===rows.length-1} nextAt={row.kind==='reasoning'?rowStart(rows[v.index+1]):undefined}
              reveal={activeMatch?.rowIndex===v.index?activeMatch.itemId:undefined}
              turn={info&&info.complete&&info.work>0?{durationMs:info.durationMs,open:isTurnOpen(info.id),onToggle:()=>setTurn(info.id,!isTurnOpen(info.id)),summary:turnWork.get(info.id)?.summary,failed:turnWork.get(info.id)?.failed}:info&&!info.complete&&live&&info.id===turnModel.last?{live:rowStart(row)??''}:undefined}/>}
            {live && !hidden && v.index===rows.length-1 && <InlineSession chatId={chatId}/>}
            {(()=>{
              // Edits stay visible after a turn even when its work is folded (Codex/Cursor): one Edited row per file, full diffs.
              const turnId=turnEnds.get(v.index),end=turnId?turnModel.turns.get(turnId):undefined,work=turnId?turnWork.get(turnId):undefined;
              return turnId&&end?.complete&&work&&(work.edits||(turnId===turnModel.last&&gitTurnFiles>0))?<AreaBoundary area="this turn's changes" scope="item" resetKey={work.items}><TurnFileChanges items={work.items} chatId={chatId} turnId={turnId} latest={turnId===turnModel.last} showPill={turnId!==turnModel.last}/></AreaBoundary>:null;
            })()}
          </div>;
        })}
        {live&&<div className="timeline-row timeline-tail" style={{transform:`translateY(${totalSize-TAIL_HEIGHT}px)`}}><WorkingTail items={items} provider={startingProvider}/></div>}
        {waitingRow&&<div className="timeline-row timeline-tail" style={{transform:`translateY(${totalSize-TAIL_HEIGHT}px)`}}><WaitingTail label={waitingRow.label} since={waitingRow.since}/></div>}
      </div>
    </div></LaterEditsContext.Provider>
    {away&&<button className="jump-latest" onClick={jumpToLatest} aria-label={unread?'New activity — jump to latest':'Jump to latest'}><ArrowUp size={14} style={{transform:'rotate(180deg)'}}/>{unread&&<span>New activity</span>}</button>}
    {navigationNotice&&<div className="turn-navigation-status" role="status">{navigationNotice}</div>}
    </div>
  );
}


const NO_ITEMS:TimelineItem[]=[];
/** #1262: `.center[data-conversation-title]` (work-controls.css) while a title is shown. `.center:has(.conversation-title)` made every key
 *  typed in the composer restyle the whole conversation. */
const titledCenters=new WeakMap<Element,number>();
function markTitled(node:Element|null):(()=>void)|undefined {
  const center=node?.closest('.center');if(!center)return;
  titledCenters.set(center,(titledCenters.get(center)??0)+1);center.setAttribute('data-conversation-title','');
  return()=>{const left=(titledCenters.get(center)??1)-1;titledCenters.set(center,left);if(!left)center.removeAttribute('data-conversation-title');};
}
function ConversationTitle({chat,folderPath}:{chat:Chat;folderPath?:string}) {
  const [open,setOpen]=useState(false);
  const self=useRef<HTMLButtonElement>(null);
  useLayoutEffect(()=>markTitled(self.current),[]);
  async function show(button:HTMLButtonElement) {
    if(open)return;
    const rect=button.getBoundingClientRect();
    setOpen(true);
    try { await openChatMenu(chat,rect.left,rect.bottom+4,'header',()=>requestRename(chat.id)); }
    finally {
      setOpen(false);
      if(button.isConnected && document.activeElement===document.body)button.focus({preventScroll:true});
    }
  }
  return <button ref={self} type="button" className="conversation-title" title={folderPath?`${chat.title} — ${folderPath}`:chat.title}
    aria-label={`Conversation actions for ${chat.title}`} aria-haspopup="menu" aria-expanded={open}
    onClick={event=>void show(event.currentTarget)}
    onKeyDown={event=>{if(event.key==='ArrowDown'){event.preventDefault();void show(event.currentTarget);}}}>
    <span className="chat-head-title" dir="auto">{chat.title}</span><ChevronDown size={14} aria-hidden="true"/>
  </button>;
}

export function ChatView(): React.ReactElement {
  const state = useStoreSlice('contextTelemetry','sending','showInlineFileDiffs','snapshot','timelines','timelineEarlier');
  const chat = activeChat();
  const newChat = useNewChatDraft();
  const [scrolled,setScrolled]=useState(false);
  useEffect(()=>setScrolled(false),[chat?.id]);
  const liveItems=(chat&&state.timelines[chat.id]?.value)||NO_ITEMS;
  // #1245: a long chat holds its latest rows; the turn list and the import banner still read the whole chat.
  const history=useChatHistory(chat?.id);
  const older=useOlderHistory(chat?.id);
  const replies=useStoreSelector(current=>chat?current.timelineDigests[chat.id]?.replies:undefined);
  const olderTurns=useMemo(()=>older.length?summarizeOlderTurns(older,replies):undefined,[older,replies]);
  useEffect(()=>{
    if(!chat?.folderId || newChat.open || chat.status!=='completed')return;
    const reply=liveItems.findLast(item=>item.kind==='assistant');
    if(reply)return followReplyPull(chat.id,chat.folderId,reply.text,chat.links,reply.id);
  },[chat?.id,chat?.folderId,chat?.status,newChat.open,liveItems]);
  // PER-14: "Reconnecting" only when the transport actually failed; a quiet provider on a healthy
  // transport is just running, and missed events resync from a snapshot instead of spinning forever.
  const stream=useStreamHealth(chat?.id,liveItems,!!chat&&chat.status==='running');
  const stalled=stream.presence==='reconnecting'||stream.presence==='offline';
  // #1371: what the chat waits on after its turn, for the working row.
  const waitEntries=useChatWaits(chat?.id,chat?.waits);
  const waiting=useMemo(()=>waitingLabel(waitEntries),[waitEntries]);

  // New chat is a draft until its first message: no chat row exists yet.
  if (newChat.open || !chat) return <NewChatScreen />;

  const folder = state.snapshot?.folders.find((f) => f.id === chat.folderId);
  const timeline = state.timelines[chat.id] ?? { phase: 'idle' as const };
  const project = chat.projectId ? state.snapshot?.projects.find(p=>p.id===chat.projectId) : undefined;
  const headStatus = displayStatus(chat, liveItems, stalled);
  const retryId = retryTarget(liveItems, chat.status === 'running' || chat.status === 'stopping');
  const place = project?.name ?? folder?.name, placeTitle = project ? project.goal || project.name : folder?.path;

  return (
    <ProjectConversation key={chat.id} projectId={project?.id} items={timeline.value??[]}>
    <div className={chat.assistant?'chat is-assistant':'chat'}>
      <header className="chat-head" data-scrolled={scrolled||undefined}>
        <StatusDot status={headStatus} showLabel={headStatus!=='idle'&&headStatus!=='completed'} />
        {chat.assistant?<AssistantProfile key={chat.id} chat={chat}/>:<ConversationTitle key={chat.id} chat={chat} folderPath={folder?.path}/>}
        {folder && <span className="chat-head-folder" title={folder.path}><Folder size={12} aria-hidden="true"/>{folder.name}</span>}
        {timeline.phase==='ready'&&(()=>{const imported=importedNotice(history);return imported?.data?<ImportOrigin data={imported.data}/>:null;})()}
        <TeamFaces/>
        <CompareChip chatId={chat.id}/>
        {(headStatus==='reconnecting'||stream.transport!=='connected')&&<ReconnectingPill/>}
      </header>
      {chat.originChatId&&(()=>{const origin=state.snapshot?.chats.find(c=>c.id===chat.originChatId);return <ForkOrigin title={origin?.title} onOpen={origin?()=>void selectChat(origin.id):undefined}/>;})()}
      <RecoveryNotice key={`${chat.id}:${chat.providerThreadId ?? ""}:${chat.providerTurnId ?? ""}:${chat.recovery?.kind ?? ""}`} chat={chat} onRetry={retryId?()=>retryTurn(chat.id,retryId):undefined}/>
      {timeline.phase === 'loading' || timeline.phase === 'idle' ? (
        <div className="chat-loading" role="status">
          Loading conversation…
        </div>
      ) : timeline.phase === 'error' ? (
        <div className="chat-error" role="alert">
          <p>{timeline.error}</p>
          <button type="button" onClick={() => retryTimeline(chat.id)}>
            Retry
          </button>
        </div>
      ) : (timeline.value?.length ?? 0) === 0 ? (
        <div className="chat-empty chat-empty-timeline">
          <h2 className="chat-empty-prompt">{chat.assistant?'Message '+chat.title:project?'What should the team work on?':<>What should we build{place?<> in <u title={placeTitle}>{place}</u></>:null}?</>}</h2>
        </div>
      ) : (
        <Timeline key={`timeline:${chat.id}`} items={timeline.value ?? []} chatId={chat.id} onScrolled={setScrolled} running={chat.status==='running'||chat.status==='stopping'||!!state.sending[chat.id]} waiting={waiting} planMode={chat.mode==='plan'}
          earlier={state.timelineEarlier[chat.id]} onEarlier={all=>loadEarlierTimeline(chat.id,{all})} olderTurns={olderTurns} />
      )}
      {timeline.value&&<LiveAnnouncer key={`announce:${chat.id}`} status={chat.status} items={timeline.value}/>}
      <TurnChanges key={`changes:${chat.id}`} items={timeline.value??[]} inline={state.showInlineFileDiffs} folder={folder?{id:folder.id,name:folder.name}:undefined}/>
      <LocalServerCards key={`servers:${chat.id}`} chatId={chat.id}/>
      <Composer key={`composer:${chat.id}`} chat={chat} />
      <EnvironmentFooter key={`env:${chat.id}`} chat={chat} folder={folder} project={project} telemetry={state.contextTelemetry[chat.id]}/>
    </div></ProjectConversation>
  );
}

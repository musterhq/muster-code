import {ChatBubble,mentionedAgent} from '../project-studio/ChatBubble';
import React,{useEffect,useRef,useState} from 'react';
import {startActiveInterval} from '../renderer/windowActivity';
import {ArrowUp,AtSign,LockKeyhole,UsersRound,RefreshCw,MessagesSquare} from 'lucide-react';
import type {Result} from '../main/enterprise/session';
import './project-thread.css';

export type ThreadDraft={text:string; pending?:{body:string;id:string}};
type Props={workspace:string;project:string;name:string;user:string;privateRoom:boolean;agent:string;roster:boolean;draft:ThreadDraft};
export function ProjectThread({workspace,project,name,user,privateRoom,agent,roster,draft}:Props){
 const [rows,show]=useState<Result['rows']>([]),[text,type]=useState(draft.text);
 const [busy,wait]=useState(false),[loading,load]=useState(true),[warning,warn]=useState(''),[waiting,reply]=useState(false);
 const seq=useRef(0),pending=useRef(false),reading=useRef(false),input=useRef<HTMLTextAreaElement>(null),log=useRef<HTMLDivElement>(null),follow=useRef(true);
 const scope={workspace,project};
 const [members,setMembers]=useState<{id:string;name:string}[]>([]);
 useEffect(()=>{
  let live=true;
  if(roster)void window.entry.run('project_room',{workspace,project}).then(result=>{
   if(live)setMembers((result as Result).rows.filter(r=>r.kind==='member'&&r.state==='enabled'&&r.name).map(r=>({id:r.id,name:r.name})));
  }).catch(()=>{if(live)setMembers([])});
  return()=>{live=false};
 },[roster,workspace,project]);
 const responding=busy&&draft.pending?mentionedAgent(draft.pending.body,[...(agent?[{id:agent,name:agent}]:[]),...members]):undefined;
 function receive(result:Result){
  if(result?.revoked||!Array.isArray(result?.rows))throw Error();
  show(result.rows);load(false);warn('');
  const receipt=result.rows.find(r=>r.delivery==='sent'||r.delivery==='waiting');
  if(!draft.pending)return;
  if(receipt?.delivery==='waiting'){reply(true);warn('Message saved. The agent has not answered yet.');return}
  if(receipt?.delivery==='sent')finish();
  else warn('Delivery unconfirmed. Retry the same message to check it.');
 }
 function finish(){
  if(draft.text.trim()===draft.pending?.body){draft.text='';type('')}
  draft.pending=undefined;reply(false);warn('');
 }
 async function refresh(){
  if(pending.current||reading.current)return;
  const n=++seq.current;reading.current=true;
  try{
   const result=await window.entry.run('project_messages',{...scope,...(draft.pending?{receipt:draft.pending.id}:{})}) as Result;
   if(n===seq.current)receive(result);
  }catch{if(n===seq.current){show([]);load(false);warn('Cannot load this project discussion. Check your access and retry.')}}
  finally{reading.current=false}
 }
 useEffect(()=>{
  void refresh();const check=()=>{if(!document.hidden)void refresh()};
  const stopTimer=startActiveInterval(check,5000,'visible');window.addEventListener('focus',check);
  return()=>{seq.current++;stopTimer();window.removeEventListener('focus',check)}
 },[workspace,project]);
 useEffect(()=>{if(follow.current&&log.current)log.current.scrollTop=log.current.scrollHeight},[rows,busy]);
 async function send(){
  const body=text.trim();if(!body||body.length>4000||pending.current)return;
  const attempt=draft.pending?.body===body?draft.pending:{body,id:crypto.randomUUID()};
  draft.pending=attempt;pending.current=true;wait(true);warn('');follow.current=true;const n=++seq.current;
  try{
   const result=await window.entry.run('project_message',{...scope,body,request_id:attempt.id}) as Result;
   if(n!==seq.current)return;
   receive(result);
   if(!result.rows.some(r=>r.delivery==='waiting')&&result.rows.some(r=>r.delivery==='sent'))input.current?.focus();
  }catch{if(n===seq.current)warn('Could not confirm delivery. Your message is still here.')}
  finally{pending.current=false;if(n===seq.current){wait(false);if(draft.pending)void refresh()}}
 }
 return <section className="project-thread" aria-label={'Discussion · '+name}>
  <div className="pt-audience">{privateRoom?<LockKeyhole/>:<UsersRound/>}<span>{privateRoom?'Only you': 'Visible to workspace members'} · {name}</span><button title="Refresh discussion" aria-label="Refresh discussion" onClick={()=>void refresh()}><RefreshCw/></button></div>
  <div className="pt-log" role="log" ref={log} onScroll={e=>{const el=e.currentTarget;follow.current=el.scrollHeight-el.clientHeight-el.scrollTop<60}}>
   {!rows.length&&!warning&&<div className="pt-empty"><MessagesSquare/><strong>{loading?'Loading discussion…':'Start a discussion'}</strong>{!loading&&<p>{agent?'Mention @'+agent+' for an answer here. ':''}Use Orchestrator to assign work to a ticket.</p>}</div>}
   {rows.map(r=><div className="pt-message" key={r.id}><ChatBubble name={r.author||r.owner} mine={!r.author&&r.owner===user} agent={!!r.author} stamp={r.creation}>{r.body}</ChatBubble></div>)}
   {busy&&draft.pending&&<>
    {!waiting&&<ChatBubble mine name="You">{draft.pending.body}</ChatBubble>}
    {responding?<ChatBubble name={responding} agent typing/>:<small role="status">Sending…</small>}
   </>}
  </div>
  {warning&&<div className="pt-notice" role="alert">{warning}</div>}
  <form onSubmit={e=>{e.preventDefault();void send()}}>
   <textarea aria-label="Project message" ref={input} rows={2} maxLength={4000} disabled={busy||loading} value={busy?'':text} placeholder={'Message '+name+'…'}
    onChange={e=>{draft.text=e.target.value;type(draft.text)}} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send()}}}/>
   <div>{agent&&<button type="button" disabled={busy||text.length+agent.length+2>4000} onClick={()=>{const prefix='@'+agent+' ';if(!text.startsWith(prefix)){draft.text=prefix+text;type(draft.text)}input.current?.focus()}}><AtSign/>{agent}</button>}
   <button className="pt-send" aria-label="Send project message" disabled={!text.trim()||busy||loading}>{busy?'Sending…':draft.pending?.body===text.trim()?waiting?'Retry reply':'Retry':'Send'}<ArrowUp/></button></div>
  </form>
 </section>
}

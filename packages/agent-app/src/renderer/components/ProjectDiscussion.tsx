import {ChatBubble} from '../../project-studio/ChatBubble';
import React, { useCallback, useEffect, useState, useRef } from 'react';
import type { Chat, TimelineItem } from '../../shared/protocol';
import { invoke, subscribe } from '../bridge';
import { getState, sendMessage, setComposerDraft } from '../store';
import { MessageBody } from './MessageBody';
import './project-discussion.css';

const errorText = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
const SHOWN = new Set<TimelineItem['kind']>(['user', 'assistant', 'notice']);
const speaker=(i:TimelineItem)=>typeof i.data?.agentName==='string'&&i.data.agentName.trim()?i.data.agentName:'Assistant';

/** #1207: the project's one Discussion is its newest unarchived chat. */
export function discussionFor(chats: Chat[], projectId: string): Chat | undefined {
  return chats.filter(c => c.projectId === projectId && !c.archived).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0];
}

const pendingDrafts=new Map<string,string>();
const lastSelected=new Map<string,string>();
function preferred(chats:Chat[],projectId:string){
 return chats.find(c=>c.projectId===projectId&&!c.archived&&c.id===lastSelected.get(projectId))?.id??discussionFor(chats,projectId)?.id;
}
/** #1207: the real transcript and composer of the project's Discussion, pinned to one chat so new replies never switch it or drop the draft.
 *  #1265: replies render with the chat view's Markdown renderer. */
export function ProjectDiscussion({ projectId, archived, chats, onOpenChat }: { projectId: string; archived: boolean; chats: Chat[]; onOpenChat?: (id: string) => void }): React.ReactElement {
  const [chatId, setChatId] = useState<string | undefined>(() => preferred(chats,projectId));
  const [items, setItems] = useState<TimelineItem[] | null>(null);
  const [draft, setDraft] = useState(()=>pendingDrafts.get(projectId)||'');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const generation=useRef(0);
  const log=useRef<HTMLOListElement>(null);
  const follow=useRef(true);
  useEffect(()=>{if(log.current&&follow.current)log.current.scrollTop=log.current.scrollHeight},[items]);
  useEffect(() => { if (!chatId&&!pendingDrafts.has(projectId))setChatId(preferred(chats,projectId)); }, [chats, projectId, chatId]);
  useEffect(() => { setChatId(preferred(chats,projectId)); setItems(null);setDraft(pendingDrafts.get(projectId)||''); }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if(chatId){lastSelected.set(projectId,chatId);setDraft(getState().composerDrafts[chatId]?.text ?? '');} }, [chatId,projectId]);
  const load = useCallback(async () => {
    if (!chatId) return;
    const n=++generation.current;
    try { const res=await invoke('chat.timeline', {id:chatId,select:false}); if(n===generation.current){setItems(res.items);setError('')} }
    catch(cause){if(n===generation.current){setItems([]);setError(errorText(cause))}}
  }, [chatId]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => subscribe(event => {
    const e = event as { type?: string; chatId?: string };
    if ((e.type === 'timelinePatch' || e.type === 'timeline') && e.chatId === chatId) void load();
  }), [chatId, load]);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const text=draft.trim(); if(!text||busy||archived)return;
    setBusy(true);setError('');follow.current=true;
    try {
      let id=chatId;
      if(!id){
        const chat=await invoke('chat.create',{projectId});
        id=chat.id;pendingDrafts.delete(projectId);setComposerDraft(id,text);setChatId(id);setItems([]);
      }
      if(await sendMessage(id,text)){setDraft('');void load()}
      else setError('Could not confirm delivery. Your draft is still here.');
    }catch(cause){setError(errorText(cause))}
    finally{setBusy(false)}
  };
  const onDraft=(value:string)=>{
    setDraft(value);
    if(chatId)setComposerDraft(chatId,value);
    else if(value)pendingDrafts.set(projectId,value);
    else pendingDrafts.delete(projectId);
  };
  const choices=chats.filter(c=>c.projectId===projectId&&!c.archived);
  const running=chats.some(c=>c.id===chatId&&c.status==='running');
  const shown=(items??[]).filter(i=>SHOWN.has(i.kind)&&(i.text.trim()||(running&&i.kind==='assistant'&&i.status==='running')));
  return <section className="pd-panel" aria-label="Discussion" data-chat-id={chatId}>
    {chatId && onOpenChat && <div className="pd-bar">{choices.length>1?<select aria-label="Project chat" value={chatId} disabled={busy} onChange={e=>{generation.current++;setItems(null);setDraft('');setChatId(e.target.value);follow.current=true}}>{choices.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select>:<strong>{choices[0]?.title}</strong>}<span className="task-toolbar-spacer"/><button type="button" className="settings-button secondary" onClick={() => onOpenChat(chatId)}>Open full chat</button></div>}
    <ol ref={log} onScroll={e=>{const node=e.currentTarget;follow.current=node.scrollHeight-node.clientHeight-node.scrollTop<64}} className="pd-transcript" aria-live="polite">
      {!chatId?<li className="ws-faint">Start the discussion below.</li>:items === null ? <li className="ws-faint">Loading discussion…</li> : shown.length === 0 ? <li className="ws-faint">No messages yet.</li>
        : shown.map(i => <li key={i.id} className={`pd-item is-${i.kind}`}>{i.kind==='notice'&&!i.data?.agentName?<small className="ws-faint">{i.text}</small>:<ChatBubble typing={running&&i.kind==='assistant'&&i.status==='running'} name={speaker(i)} mine={i.kind==='user'} agent={i.kind!=='user'} stamp={i.createdAt}>{i.kind==='assistant'?<MessageBody text={i.text} animate linkFiles reports chatId={i.chatId} itemId={i.id}/>:i.text}</ChatBubble>}</li>)}
    </ol>
    {error && <p className="project-status" role="alert">{error}</p>}
    {!archived && <form className="pd-composer" onSubmit={event => void submit(event)}>
      <textarea disabled={busy} aria-label="Message this project" value={draft} placeholder="Message this project…" rows={3}
        onInput={event=>onDraft(event.currentTarget.value)}
        onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }}/>
      <button type="submit" className="settings-button" disabled={busy || !draft.trim()}>Send</button>
    </form>}
  </section>;
}

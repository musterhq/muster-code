// Adapted from recentThreads and SidebarEnvironmentFilter at 7d83e0ca.
// Copyright (c) 2026 T3 Tools Inc. MIT — see licenses/t3code-MIT.txt.
import React, {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {Server} from 'lucide-react';
import type {Chat, Snapshot} from '../../shared/protocol';
import type {ChatEnvironmentKind as Environment} from '../../shared/domains/sandbox-protocol';
import {invoke, subscribe} from '../bridge';
import {focusComposer} from '../focus';
import {closeNewChat, getNewChatDraft} from '../newChatDraft';
import {getState, selectChat} from '../store';
import {HOST_ENV_LABEL} from './EnvironmentFooter';
import './recent-chats.css';

const environments = ['host', 'sandbox'] as const;
const empty: Chat[] = [];

/** Only read environment metadata when filtering, never a request per row on cold open. */
export function useEnvironmentFilter(snapshot: Snapshot | null) {
  const [excluded, setExcluded] = useState<Set<Environment>>(new Set());
  const [known, setKnown] = useState(new Map<string, Environment>());
  const chats = snapshot?.chats ?? empty;
  const restricted = excluded.size === 1;
  // Activity updates must not restart a scan. Reconcile only membership changes.
  const membership = useMemo(() => restricted ? JSON.stringify(chats.map(c => c.id)) : '', [chats, restricted]);
  useEffect(() => {
    if (!membership) { setKnown(new Map()); return; }
    const ids = new Set<string>(JSON.parse(membership));
    const found = new Map<string, Environment>();
    let stopped = false;
    const off = subscribe(event => {
      if (event.type !== 'sandboxEnvironment' || !ids.has(event.chatId)) return;
      found.set(event.chatId, event.environment.env);
      setKnown(new Map(found));
    });
    async function load() {
      for (const chatId of ids) {
        if (stopped) return;
        const status = await invoke('sandbox.chatEnvironment.get', {chatId}).catch(() => null);
        if (stopped) return;
        // Never infer host access from an unavailable status, or overwrite a newer event.
        if (status?.env && !found.has(chatId)) found.set(chatId, status.env);
        if (found.size % 16 === 0) setKnown(new Map(found));
      }
      if (!stopped) setKnown(new Map(found));
    }
    void load();
    return () => { stopped = true; off(); };
  }, [membership]);
  const filtered = useMemo(() => !snapshot || !excluded.size ? snapshot : {...snapshot, chats: chats.filter(chat => {
    const kind = known.get(chat.id);
    return kind && !excluded.has(kind);
  })}, [snapshot, chats, excluded, known]);
  return {filtered, excluded, setExcluded};
}

export function EnvironmentFilter({excluded, setExcluded}: Pick<ReturnType<typeof useEnvironmentFilter>, 'excluded'|'setExcluded'>) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: Event) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  return <div ref={ref} className="environment-filter" onKeyDown={event => {
    if (event.key==='Escape' && open) { event.preventDefault(); setOpen(false); ref.current?.querySelector('button')?.focus(); }
  }}>
    <button type="button" className="icon-button" aria-label="Filter environments" title="Filter environments" aria-expanded={open} aria-pressed={!!excluded.size} onClick={()=>setOpen(!open)}><Server aria-hidden="true"/></button>
    {open && <div className="ui-menu" role="group" aria-label="Included environments">
      <button type="button" role="checkbox" data-environment="all" aria-checked={excluded.size===1?'mixed':excluded.size===0} onClick={()=>setExcluded(new Set(excluded.size?[]:environments))}>All environments</button>
      {environments.map(kind => <button type="button" key={kind} role="checkbox" data-environment={kind} aria-checked={!excluded.has(kind)} onClick={()=>{
        const next = new Set(excluded);
        if (next.has(kind)) next.delete(kind); else next.add(kind);
        setExcluded(next);
      }}>{kind==='host'?HOST_ENV_LABEL:'Sandbox'}</button>)}
    </div>}
  </div>;
}

interface Session { rows: Chat[]; index: number; covered: boolean; shown: boolean }
function start(chats: Chat[], visits: string[], backwards: boolean): Session | null {
  const candidates = chats.filter(c => !c.archived && !c.assistant);
  const byId = new Map(candidates.map(c => [c.id, c]));
  const rows: Chat[] = [];
  for (const id of visits) {
    const chat = byId.get(id);
    if (chat) { rows.push(chat); byId.delete(id); }
  }
  const own = rows.length;
  if (own < 10) rows.push(...[...byId.values()].sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).slice(0,10-own));
  const state = getState();
  const covered = getNewChatDraft().open || state.screen !== 'work' || rows[0]?.id !== state.activeChatId;
  if (rows.length <= (covered ? 0 : 1)) return null;
  const index = covered ? 0 : backwards ? (own >= 2 ? own : rows.length) - 1 : 1;
  return {rows, index, covered, shown:false};
}

/** Keep the order frozen while Ctrl is held. Do not activate or mount previews. */
export function RecentChats({chats, active}: {chats: Chat[]; active: string|null}) {
  const visits = useRef<string[]>([]);
  const latest = useRef(chats);
  const [view, setView] = useState<Session|null>(null);
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{ latest.current=chats; },[chats]);
  useLayoutEffect(()=>{
    if (active) visits.current=[active,...visits.current.filter(id=>id!==active)];
  },[active]);
  useLayoutEffect(()=>{list.current?.querySelector('[aria-selected=true]')?.scrollIntoView?.({block:'nearest'});},[view]);
  const choose = useRef<(index:number)=>void>(()=>{});
  useEffect(()=>{
    let session: Session|null = null;
    let timer: ReturnType<typeof setTimeout>|undefined;
    const cancel = () => { clearTimeout(timer); session=null; setView(null); };
    const commit = (index=session?.index) => {
      if (!session || index===undefined) return;
      const id = session.rows[index]?.id;
      const skip = index===0 && !session.covered;
      cancel();
      if (skip || !id || !latest.current.some(c=>c.id===id && !c.archived && !c.assistant)) return;
      closeNewChat();
      void selectChat(id).then(()=>{
        const state = getState();
        if (state.activeChatId===id && state.screen==='work' && !state.pendingJump && !getNewChatDraft().open) focusComposer();
      });
    };
    choose.current=commit;
    const cycle = (reverse: boolean) => {
      if (session) {
        const n=session.rows.length;
        session={...session, index:(session.index+(reverse?-1:1)+n)%n, shown:true};
        setView(session);
      } else {
        session=start(latest.current,visits.current,reverse);
        if (session) timer=setTimeout(()=>{if(session){ session={...session,shown:true}; setView(session); }},200);
      }
    };
    const menu = (event:Event) => { cycle(event.type==='muster:prev-chat'); commit(); };
    const down = (event:KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode===229) return;
      if (session && event.key==='Escape') cancel();
      else if (session && event.key==='Enter') commit();
      else if (session && !event.ctrlKey) { commit(); return; }
      else if (event.ctrlKey && !event.metaKey && !event.altKey && event.key==='Tab') {
        if (!session && document.querySelector('[aria-modal=true], [role=menu], [role=alertdialog]')) return;
        cycle(event.shiftKey);
      } else return;
      event.preventDefault(); event.stopImmediatePropagation();
    };
    const up = (event:KeyboardEvent) => { if(event.key==='Control') commit(); };
    const outside = (event:PointerEvent) => { if(session && !list.current?.contains(event.target as Node)) cancel(); };
    window.addEventListener('keydown',down,true); window.addEventListener('keyup',up,true);
    window.addEventListener('blur',cancel); window.addEventListener('pointerdown',outside,true);
    window.addEventListener('muster:next-chat',menu); window.addEventListener('muster:prev-chat',menu);
    return ()=>{
      clearTimeout(timer);
      window.removeEventListener('keydown',down,true); window.removeEventListener('keyup',up,true);
      window.removeEventListener('blur',cancel); window.removeEventListener('pointerdown',outside,true);
      window.removeEventListener('muster:next-chat',menu); window.removeEventListener('muster:prev-chat',menu);
    };
  },[]);
  return view?.shown ? createPortal(<div ref={list} role="listbox" aria-label="Recent chats" className="recent-chats" data-native-preview-overlay>
    {view.rows.map((chat,i)=><button type="button" key={chat.id} role="option" aria-selected={view.index===i} title={chat.title} onClick={()=>choose.current(i)}>{chat.title||'Untitled chat'}</button>)}
  </div>,document.body) : null;
}

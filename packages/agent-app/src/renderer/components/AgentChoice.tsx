import React, {useEffect, useId, useLayoutEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {Check, ChevronDown, Search} from 'lucide-react';
import {AgentPortrait} from './AgentPortrait';
import './agent-choice.css';

type Choice = {id:string; name:string; title?:string|null; avatar?:string; unavailable?:string};
type Props = {label:string; choices:Choice[]; value:string; onChange:(id:string)=>void;
  disabled?:boolean; compact?:boolean; triggerRef?:React.RefObject<HTMLButtonElement|null>; placeholder?:string};

/** The ID is authoritative. A role, name or search hit must never identify a different agent. */
export function AgentChoice({label,choices,value,onChange,disabled,compact,triggerRef,placeholder='Choose an agent'}:Props) {
  const local=useRef<HTMLButtonElement>(null),trigger=triggerRef??local;
  const panel=useRef<HTMLDivElement>(null),filter=useRef<HTMLInputElement>(null);
  const list=useId(),[open,setOpen]=useState(false),[query,setQuery]=useState(''),[cursor,setCursor]=useState('');
  const chosen=choices.find(c=>c.id===value);
  const results=choices.filter(c=>(c.name+' '+(c.title??'')).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const enabled=results.filter(c=>!c.unavailable);
  const active=enabled.find(c=>c.id===cursor)??enabled[0];
  const close=(restore=true)=>{setOpen(false);if(restore)trigger.current?.focus({preventScroll:true});};
  const select=(c:Choice)=>{if(!disabled&&!c.unavailable){onChange(c.id);close();}};
  useLayoutEffect(()=>{
    if(!open||disabled)return;
    const button=trigger.current,menu=panel.current;
    if(!button||!menu)return;
    function place(){
      const r=button!.getBoundingClientRect();
      const vw=window.innerWidth||1200, vh=window.innerHeight||800;
      const width=Math.min(Math.max(308,r.width),vw-24);
      const below=vh-r.bottom-18,above=r.top-18;
      const up=below<280&&above>below;
      Object.assign(menu!.style,{width:width+'px',left:Math.max(12,Math.min(r.left,vw-width-12))+'px',
        maxHeight:Math.max(80,Math.min(348,up?above:below))+'px',
        top:up?'auto':r.bottom+6+'px',bottom:up?vh-r.top+6+'px':'auto'});
    }
    place();filter.current?.focus({preventScroll:true});
    const outside=(e:Event)=>{if(!button.contains(e.target as Node)&&!menu.contains(e.target as Node))close(false);};
    const escape=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!e.isComposing){e.preventDefault();e.stopPropagation();close();}};
    const move=(e:Event)=>{if(!menu.contains(e.target as Node))place();};
    window.addEventListener('resize',place);document.addEventListener('scroll',move,true);
    window.addEventListener('keydown',escape,true);document.addEventListener('pointerdown',outside,true);
    document.addEventListener('focusin',outside,true);
    return ()=>{window.removeEventListener('resize',place);document.removeEventListener('scroll',move,true);
      window.removeEventListener('keydown',escape,true);document.removeEventListener('pointerdown',outside,true);
      document.removeEventListener('focusin',outside,true);};
  },[open,disabled,trigger]);
  useEffect(()=>{if(disabled)setOpen(false);},[disabled]);
  useLayoutEffect(()=>{if(open)panel.current?.querySelector('[data-current]')?.scrollIntoView?.({block:'nearest'});},[open,active?.id,query]);
  return <>
    <button type="button" className={'agent-choice-button'+(compact?' is-compact':'')} ref={trigger} aria-label={label}
      title={chosen?[chosen.name,chosen.title].filter(Boolean).join(' · '):placeholder}
      disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-controls={open?list:undefined}
      onClick={()=>{setQuery('');setCursor(value);setOpen(!open);}}>
      {chosen&&<AgentPortrait name={chosen.name} avatar={chosen.avatar} size={compact?19:26}/>}
      <span>{chosen?.name??placeholder}</span><ChevronDown size={14}/>
    </button>
    {open&&!disabled&&createPortal(<div className="agent-choice-menu" ref={panel}>
      <div className="agent-choice-search"><Search size={15}/><input aria-label={'Search '+label} ref={filter}
        value={query} placeholder="Search by name or role" role="combobox" aria-expanded="true" aria-controls={list}
        aria-activedescendant={active?list+'-'+results.indexOf(active):undefined}
        onChange={e=>{setQuery(e.target.value);setCursor('');}}
        onKeyDown={e=>{
          if(e.nativeEvent.isComposing)return;
          if(e.key==='Tab'){close();return;}
          if(e.key==='Enter'){e.preventDefault();e.stopPropagation();if(active)select(active);return;}
          if(e.key!=='ArrowDown'&&e.key!=='ArrowUp')return;
          e.preventDefault();e.stopPropagation();
          if(active)setCursor(enabled[(enabled.indexOf(active)+(e.key==='ArrowDown'?1:-1)+enabled.length)%enabled.length].id);
        }}/></div>
      <div className="agent-choice-options" role="listbox" id={list} aria-label={label}>
        {results.map((c,i)=><button type="button" key={c.id} id={list+'-'+i} role="option" tabIndex={-1}
          aria-selected={c.id===value} disabled={!!c.unavailable} data-current={active===c||undefined}
          onMouseDown={e=>e.preventDefault()} onClick={()=>select(c)}>
          <AgentPortrait name={c.name} avatar={c.avatar} size={32}/>
          <span>{c.name}{(c.title||c.unavailable)&&<small>{[c.title,c.unavailable].filter(Boolean).join(' · ')}</small>}</span>
          {value===c.id&&<Check size={16}/>}
        </button>)}
        {!results.length&&<p role="status">No matches. Try another name or role.</p>}
      </div>
    </div>,document.body)}
  </>;
}

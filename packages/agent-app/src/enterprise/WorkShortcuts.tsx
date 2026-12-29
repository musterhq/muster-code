import React, {useState} from 'react';
import {AtSign, Boxes, Folder, MessageSquare, Paperclip, SquareSlash} from 'lucide-react';
import {ComposerMenuList, firstRow, nextRow, type MenuRow} from '../renderer/components/ComposerMenuList';
import {readSlashQuery, readMentionQuery, scoreItem} from '../renderer/components/composerMenus';

type Props = {
  draft:string; scope:string; enabled:boolean; agent:string; team:boolean; people:string[]; specialists?:Record<string,string>[]; files:string[];
  assigned:{id:string;name:string;description:string}[];selectSkill:(id:string)=>void;
  tools:{name:string;description:string;insert:string}[];
  commands:Record<string, [string,()=>void] | false | undefined>;
  update:(text:string,caret:number)=>void;
};
export function useWorkShortcuts(props:Props) {
  const [cursor,setCursor]=useState<{position:number;key:string}>();
  const [index,select]=useState(0);
  function dismiss(){setCursor(undefined);select(0);}
  function track(el:HTMLTextAreaElement){
    if(el.selectionStart!==el.selectionEnd)return dismiss();
    setCursor({position:el.selectionStart,key:props.scope+el.value});select(0);
  }
  const caret=cursor?.key===props.scope+props.draft&&props.enabled?cursor.position:0;
  const slash=readSlashQuery(props.draft,caret);
  const trigger=slash??readMentionQuery(props.draft,caret);
  const rows:MenuRow[]=[];
  if(trigger){
    const replace=(insert:string)=>{
      const prefix=props.draft.slice(0,trigger.start)+insert;
      props.update(prefix+props.draft.slice(caret),prefix.length);
      dismiss();
    };
    const add=(section:string,label:string,description:string,icon:React.ReactNode,run:()=>void)=>{
      const score=scoreItem(label.slice(1),description,trigger.query);
      if(score!==null)rows.push({key:section+label,section,label,description,icon,run,score});
    };
    if(slash){
      for(const [name,command] of Object.entries(props.commands)){
        if(command)add('Commands','/'+name,command[0],<SquareSlash size={15}/>,()=>{replace('');command[1]();});
      }
      if(!props.team)for(const skill of props.assigned)
        add('Skills','/'+skill.name,skill.description,<Boxes size={15}/>,()=>{replace('');props.selectSkill(skill.id);});
      if(!props.team)for(const tool of props.tools)
        add('Skills','/'+tool.name,tool.description,<Boxes size={15}/>,()=>replace(tool.insert+' '));
    }else{
      if(props.agent) add('Agent','@'+props.agent,props.team?'Reply here in Discussion':'This chat',<MessageSquare size={15}/>,
        ()=>replace('@'+props.agent+' '));
      if(props.team)for(const member of props.specialists ?? []){
        if(member.id.toLowerCase()===props.agent.toLowerCase())continue;
        add('Agent','@'+member.id,[member.name,member.role,'Reply here'].filter(Boolean).join(' · '),
          <MessageSquare size={15}/>,()=>replace('@'+member.id+' '));
      }
      if(props.team)for(const person of new Set(props.people))add('Team','@'+person,'Workspace participant',<AtSign size={15}/>,()=>replace('@'+person+' '));
      if(!props.team)for(const file of props.files)add('Files','@'+file,'Attached file',<Paperclip size={15}/>,()=>replace('@'+file+' '));
      if(!props.team)for(const tool of props.tools)add('Tools','@'+tool.name,tool.description,<Boxes size={15}/>,()=>replace(tool.insert+' '));
      if(props.commands.project)add('Workspace','@project','Open project board',<Folder size={15}/>,()=>{replace('');if(props.commands.project)props.commands.project[1]();});
    }
    if(trigger.query)rows.sort((a,b)=>a.score-b.score);
  }
  const active=rows[index]?index:firstRow(rows);
  function keyDown(e:React.KeyboardEvent<HTMLTextAreaElement>){
    if(!trigger)return false;
    if(e.nativeEvent.isComposing||e.keyCode===229)return true;
    if(e.key==='Escape'){dismiss();}
    else if(e.key==='ArrowDown'||e.key==='ArrowUp') select(nextRow(rows,active,e.key==='ArrowDown'?1:-1));
    else if((e.key==='Enter'||e.key==='Tab')&&!e.shiftKey&&!e.ctrlKey&&!e.metaKey&&rows[active])rows[active].run();
    else return false;
    e.preventDefault();return true;
  }
  return {track,dismiss,keyDown,panel:trigger&&<div className={'work-shortcut-menu composer-popover composer-caret-popover'+(slash?' is-slash':'')} role="dialog" aria-label={slash?'Commands':'Mentions'}>
    <ComposerMenuList rows={rows} active={active} onActive={select} id="work-shortcuts" label={slash?'Commands':'Mentions'} empty={slash?'No matching commands':'No matching mentions'}/>
    <p className="composer-menu-section">↑↓ to choose · Enter or Tab to insert · Esc to dismiss</p>
  </div>};
}

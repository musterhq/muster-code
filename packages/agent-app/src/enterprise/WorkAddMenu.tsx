import { device } from '../shared/device-noun.ts';
import React, {useLayoutEffect, useRef, useState} from 'react';
import {AppWindow, Boxes, DraftingCompass, Files, Folder, FolderKanban, Monitor, Paperclip} from 'lucide-react';
import {ComposerMenuList, firstRow, nextRow, type MenuRow} from '../renderer/components/ComposerMenuList';
import {scoreItem} from '../renderer/components/composerMenus';
import '../renderer/components/composer-popover.css';

type Action = () => void;
type Props = {labels?:Record<string,string>; webAction?:Action; computer?:Action; computerAllowed?:boolean; canAdd:boolean; reading:boolean; pick:Action; folder:Action; capture:Action; skills:Action; project?:Action; records?:Action; sampleDrawing?:Action;drawing?:Action};

export function WorkAddMenu(props: Props) {
  const menu=useRef<HTMLDivElement>(null);
  const [query, setQuery]=useState('');
  const [highlight, setHighlight]=useState(-1);
  useLayoutEffect(()=>menu.current?.focus(),[]);
  const rows: MenuRow[]=[];
  function add(key:string,label:string,icon:React.ReactNode,run:Action|undefined,description?:string,disabled=false) {
    const score=scoreItem(label,description,query);
    if(run&&score!==null)rows.push({key,label,icon,run,description,score,section:'Add',disabled:disabled||props.reading});
  }
  add('files',props.labels?.files||'Files and folders',<Paperclip size={15}/>,props.pick,
    props.canAdd ? 'Choose files · ⌘U' : 'Ask your administrator to allow files in private chats',!props.canAdd);
  if(props.canAdd) {
    add('folder','Add folder',<Folder size={15}/>,props.folder,'Up to 5 supported files · 5 MB total');
    add('capture','Capture window',<Monitor size={15}/>,props.capture,'Choose a window to attach');
  }
  add('web-action','Browser use',<AppWindow size={15}/>,props.webAction,'Use the workspace browser in this chat');
  add('computer',props.labels?.computer||'Computer use',<Monitor size={15}/>,props.computer,props.computerAllowed?'Work in a native app on ' + device().lower:'Requires Full access on macOS');
  add('project','Work in a project',<FolderKanban size={15}/>,props.project,'Open the assigned board');
  add('skills',props.labels?.skills||'Skills & plugins',<Boxes size={15}/>,props.skills,'Choose a skill or approved workspace tool');
  add('record','Find a record',<Files size={15}/>,props.records);
  add('drawing','Open DWG or DXF',<DraftingCompass size={15}/>,props.drawing);
  add('sampleDrawing','Warehouse demo',<Boxes size={15}/>,props.sampleDrawing,'Layered DXF and 3D model');
  rows.sort((a,b)=>a.score-b.score);
  const active=rows[highlight]&&!rows[highlight].disabled?highlight:firstRow(rows);
  return <div className="composer-popover composer-plus-popover work-shortcut-menu" ref={menu}
    tabIndex={-1} role="dialog" aria-label="Add files and more"
    aria-activedescendant={active>=0?'work-add-options-'+active:undefined}
    onKeyDown={event=>{
      if(event.nativeEvent.isComposing||event.altKey||event.ctrlKey||event.metaKey)return;
      if(event.key==='ArrowDown'||event.key==='ArrowUp')setHighlight(nextRow(rows,active,event.key==='ArrowDown'?1:-1));
      else if(event.key==='Enter')rows[active]?.run();
      else if(event.key==='Backspace'||event.key.length===1) {
        setHighlight(-1);
        setQuery(event.key==='Backspace'?query.slice(0,-1):(query+event.key).slice(0,80));
      } else return;
      event.preventDefault();
    }}>
    {query&&<p className="composer-menu-section">{query}</p>}
    <ComposerMenuList id="work-add-options" label="Add" rows={rows} active={active} onActive={setHighlight} empty="Nothing matches."/>
  </div>;
}

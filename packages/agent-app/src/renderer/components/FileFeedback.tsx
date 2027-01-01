import React,{useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {ArrowUp,Copy,MessageSquarePlus,Trash2,X} from 'lucide-react';
import './file-feedback.css';
import {cellAnchor,cellLabel,documentText,findCell,findQuote,pinQuote,quoteAnchor,readPins,remotePins,sheetRows,type Box,type CellAnchor,type Pin,type QuoteMatch,type TextAnchor} from './fileAnchor';

// `legacy`: the key comments were saved under before it stopped changing with each revision of the file (#1231).
type Binding={workspace:string;kind:'personal'|'upload'|'cad'|'draft'|'document'|'plan';reference:string;revision?:string;legacy?:string};
async function review(binding:Binding,base?:string,pins?:Pin[]):Promise<{base:string;pins:Pin[];legacy?:boolean}>{
 const {workspace,kind,revision}=binding;
 let reference=binding.reference;
 if(kind==='personal'){
  const keyOf=async(value:string)=>'muster:file-comments:v1:'+Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),v=>v.toString(16).padStart(2,'0')).join('');
  const key=await keyOf(reference);
  const stored=localStorage.getItem(key);
  if(!pins){
   // Migrate on read: comments saved under the old per-revision key load once, then save under the new key.
   const old=!stored&&binding.legacy&&binding.legacy!==reference?localStorage.getItem(await keyOf(binding.legacy)):null;
   const current=JSON.parse(stored||old||'{"base":"","pins":[]}');
   if(!Array.isArray(current.pins)||current.pins.length>100)throw Error('Invalid local comments');
   return old?{base:'',pins:readPins(current.pins),legacy:true}:{base:String(current.base??''),pins:readPins(current.pins)};
  }
  const current=JSON.parse(stored||'{"base":""}');
  if(current.base!==base)throw Error('Comments changed');
  // The anchor (the passage or cell a comment was made on) stays in this device's storage, like the file itself.
  const saved={base:crypto.randomUUID(),pins:pins.map(p=>({...p,quote:''}))};
  localStorage.setItem(key,JSON.stringify(saved));return {base:saved.base,pins:readPins(saved.pins)};
 }
 if(kind==='upload'||kind==='cad'){
  const bytes=new TextEncoder().encode(reference);
  reference=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
 }
 const args:Record<string,string>={workspace,kind,reference};
 if(revision)args.revision=revision;
 if(pins){
  args.base=base||'';
  // Never persist the selected passage or cell contents for local files: no quote, no anchor.
  args.pins=JSON.stringify(remotePins(pins));
 }
 const result=await window.entry.run('fileReview',args) as {rows:{base:string;pins:string}[]};
 const row=result.rows[0];
 const data=JSON.parse(row.pins);
 if(!Array.isArray(data)||data.length>100||typeof row.base!=='string'||data.some(p=>!p||typeof p.body!=='string'||typeof p.label!=='string'||typeof p.surface!=='string'||!Number.isInteger(p.which)||!Number.isInteger(p.id)||!p.rect||!['left','top','width','height'].every(k=>Number.isFinite(p.rect[k])&&p.rect[k]>=0&&p.rect[k]<=1)))throw Error('Malformed annotations');
 return {base:row.base,pins:readPins(data).map(({anchor,revision,...p})=>({...p,quote:''}))};
}
type Props={remote?:Binding;identity:object;name:string;insert?:(text:string)=>boolean|string|Promise<boolean|string>;view?:string;insertLabel?:string;revision?:string};
const memory=new WeakMap<object,Pin[]>();
const roots='.document-pane,.file-view,.artifact-viewer,.pm-editor,.review-pane,.draft-slide';
const areas='[data-pin-surface],.local-grid table,.workbook-grid table,.artifact-viewer-body,.document-surface,.sheet-wrap table,.server-output-image,.pdf-page,.patch-view,.document-page,.local-text,.md-body,.image-file img,.cad-sheet,.pm-paper,.pm-scene,canvas,video,audio,.file-document,.local-scroll,.review-prose,.review-grid,.slide-content';
const ignored='.file-feedback,.pin-layer,.annotations,.draft-tools,.fx-line,.file-head,.document-top,.work-tools,.pdf-nav,.local-tabs,.pm-bar,.cad-head,.file-annotations,.image-file-toolbar,button,input,textarea,select,a';
const clamp=(v:number)=>Math.max(0,Math.min(1,v));
function box(a:number,b:number,x:number,y:number):Box{return {left:Math.min(a,x),top:Math.min(b,y),width:Math.abs(x-a),height:Math.abs(y-b)}}
function locate(host:HTMLElement,el:Element,view:string){
 const surface=el.getAttribute('data-pin-surface')||el.tagName;
 const sheet=host.querySelector('.local-tabs [aria-pressed=true]');
 const sheetIndex=sheet?Array.from(host.querySelectorAll('.local-tabs button')).indexOf(sheet):-1;
 const context=[view,el.closest('[data-pin-view]')?.getAttribute('data-pin-view'),el.closest('.pdf-page')?.getAttribute('aria-label'),host.querySelector('.workbook-sheets [aria-selected=true]')?.textContent,host.querySelector('.pdf-nav [aria-live]')?.textContent,sheetIndex<0?'':'Sheet '+(sheetIndex+1),surface,el.getAttribute('viewBox')].filter(Boolean).join(' · ');
 const which=Array.from(host.querySelectorAll(areas)).indexOf(el);
 return {surface:context,which};
}
function anchor(el:Element,p:Pin){
 const r=el.getBoundingClientRect();
 return {left:r.left+p.rect.left*r.width,top:r.top+p.rect.top*r.height,width:p.rect.width*r.width,height:p.rect.height*r.height};
}
// Text anchors (#1231). A PDF page's text is its pdf.js text layer: one text node per item and a <br> where a line
// ends, which is the same text PdfFile publishes for every page (documentText), so offsets agree.
type TextModel={text:string;nodes:{node:Text;start:number}[]};
function textModel(root:Element):TextModel{
 const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT|NodeFilter.SHOW_ELEMENT);
 const nodes:TextModel['nodes']=[];let text='';
 for(let node=walker.nextNode();node;node=walker.nextNode()){
  if(node.nodeType===Node.TEXT_NODE){nodes.push({node:node as Text,start:text.length});text+=(node as Text).data}
  else if((node as Element).tagName==='BR')text+='\n';
 }
 return {text,nodes};
}
const textRoot=(el:Element)=>el.matches('.pdf-page')?el.querySelector('.textLayer'):el;
const pageOf=(el:Element)=>el.matches('.pdf-page')?Number(el.getAttribute('data-page'))||undefined:undefined;
function offsetIn(model:TextModel,container:Node,offset:number){
 if(container.nodeType===Node.TEXT_NODE){const hit=model.nodes.find(n=>n.node===container);return hit?hit.start+offset:undefined}
 const boundary=container.childNodes[offset];
 for(const n of model.nodes){
  if(boundary?(boundary===n.node||boundary.contains(n.node)||!!(boundary.compareDocumentPosition(n.node)&Node.DOCUMENT_POSITION_FOLLOWING)):!container.contains(n.node)&&!!(container.compareDocumentPosition(n.node)&Node.DOCUMENT_POSITION_FOLLOWING))return n.start;
 }
 return model.text.length;
}
function selectionAnchor(el:Element,range:Range):TextAnchor|undefined{
 const root=textRoot(el);if(!root)return;
 const model=textModel(root),start=offsetIn(model,range.startContainer,range.startOffset),end=offsetIn(model,range.endContainer,range.endOffset);
 if(start===undefined||end===undefined||end<=start||!model.text.slice(start,end).trim())return;
 return quoteAnchor(model.text,start,end,pageOf(el));
}
/** The text a click or drag covered on a PDF page: the text-layer items under the point or inside the box. */
function boxAnchor(el:Element,b:Box):TextAnchor|undefined{
 const root=el.matches('.pdf-page')?el.querySelector('.textLayer'):null;if(!root)return;
 const model=textModel(root),point=b.width<2&&b.height<2;let first=-1,last=-1;
 for(const {node,start} of model.nodes){
  const r=node.parentElement?.getBoundingClientRect();if(!r||!r.width||!node.data.trim())continue;
  const middle=(r.top+r.bottom)/2;
  const hit=point?b.left>=r.left&&b.left<=r.right&&b.top>=r.top&&b.top<=r.bottom:r.left<b.left+b.width&&r.right>b.left&&middle>=b.top&&middle<=b.top+b.height;
  if(hit){if(first<0)first=start;last=start+node.data.length}
 }
 return first<0?undefined:quoteAnchor(model.text,first,last,pageOf(el));
}
function rangeBox(model:TextModel,start:number,end:number):Box|undefined{
 const at=(position:number,ending:boolean)=>{
  for(const n of model.nodes){const length=n.node.data.length;if(ending?position<=n.start+length&&position>n.start:position<n.start+length&&position>=n.start)return [n.node,position-n.start] as const}
  return undefined;
 };
 const a=at(start,false),z=at(end,true);if(!a||!z)return;
 const range=document.createRange();range.setStart(a[0],a[1]);range.setEnd(z[0],z[1]);
 const rects=Array.from(range.getClientRects()).filter(r=>r.width>0&&r.height>0);if(!rects.length)return;
 const left=Math.min(...rects.map(r=>r.left)),top=Math.min(...rects.map(r=>r.top));
 return {left,top,width:Math.max(...rects.map(r=>r.right))-left,height:Math.max(...rects.map(r=>r.bottom))-top};
}
function gridAnchor(first:Element,last?:Element):CellAnchor|undefined{
 const table=first.closest('table'),rows=table&&sheetRows.get(table);
 const cell=(el?:Element)=>{const v=el?.getAttribute('data-cell')?.split(':').map(Number);return v&&v.length===2&&v.every(Number.isInteger)?{r:v[0],c:v[1]}:undefined};
 const a=cell(first),z=cell(last);if(!rows||!a)return;
 return cellAnchor(rows,a.r,a.c,table.getAttribute('aria-label')||'',z&&(z.r!==a.r||z.c!==a.c)?z:undefined);
}
const searches=new WeakMap<readonly string[],Map<string,QuoteMatch|null>>();
function searchDocument(pages:readonly string[],a:TextAnchor){
 let cache=searches.get(pages);if(!cache)searches.set(pages,cache=new Map());
 const key=JSON.stringify(a);
 if(!cache.has(key))cache.set(key,findQuote(pages,a));
 return cache.get(key)!;
}
/** placed: found, at client box b. detached: its text, row or file revision is gone. away: on another page, sheet
 * or view, or not painted yet. legacy: a comment with no anchor, placed by its saved box as before. */
type Place={state:'placed';el:Element;b:Box;label?:string;moved?:string}|{state:'detached'|'away'|'legacy';label?:string;moved?:string};
function coords(el:Element,e:PointerEvent){
 const b=el.getBoundingClientRect();
 return [clamp((e.clientX-b.left)/Math.max(1,b.width)),clamp((e.clientY-b.top)/Math.max(1,b.height))];
}
function pinLabel(el:Element,target:Element,view:string){
 const cell=target.closest('[data-pin-cell],[data-cell],td');
 const ref=cell?.getAttribute('data-pin-cell')||cell?.getAttribute('data-cell');
 const table=cell?.closest('table');
 const tabs=table?.closest('.local-preview')?.querySelectorAll('.local-tabs button');
 const grid=tabs?.length?'Sheet '+(Array.from(tabs).findIndex(t=>t.getAttribute('aria-pressed')==='true')+1):'';
 const media=el instanceof HTMLMediaElement?'At '+Math.floor(el.currentTime)+'s':'';
 return [view,grid,ref,media,el.closest('.pdf-page')?.getAttribute('aria-label'),el.closest('.local-preview')?.querySelector('.pdf-nav [aria-live]')?.textContent].filter(Boolean).join(' · ')||'Selection';
}
export function FileFeedback({remote,identity,name,insert,view='',insertLabel='Add to chat',revision}:Props){
 const button=useRef<HTMLButtonElement>(null);
 const [open,setOpen]=useState(false),[pins,setPins]=useState<Pin[]>(()=>memory.get(identity)||[]);
 const [pick,setPick]=useState<Pin>(),[text,setText]=useState(''),[notice,say]=useState('');
 const [host,target]=useState<HTMLElement|null>(null),[tick,bump]=useState(0);
 const [drag,setDrag]=useState<Pin>(),[list,show]=useState(true);
 const [sync,status]=useState<'loading'|'saved'|'saving'|'failed'|'local'>(remote?'loading':'local');
 const version=useRef(''),generation=useRef(0),pending=useRef(false),revisionNow=useRef(revision);
 revisionNow.current=revision;
 const sequence=useRef(0);
 const scopeKey=JSON.stringify([remote?.kind,remote?.workspace,remote?.revision,remote?.kind==='draft'?remote.reference:'']);
 const [retry,reload]=useState(0);
 useEffect(()=>{
  const n=++generation.current;
  pending.current=false;version.current='';
  if(!remote){status('local');return}
  setPins([]);status('loading');
  review(remote).then(result=>{
    if(n!==generation.current)return;
    // Comments migrated from the per-revision key were made on this revision of the file.
    version.current=result.base;setPins(result.legacy&&revisionNow.current?result.pins.map(p=>p.revision?p:{...p,revision:revisionNow.current}):result.pins);status('saved');
  }).catch(()=>{if(n===generation.current)status('failed')});
  return ()=>{generation.current++};
 },[identity,scopeKey,retry,remote?.reference]);

 async function write(next:Pin[]){
  if(!remote){memory.set(identity,next);setPins(next);say('');return true}
  if(pending.current||sync!=='saved')return false;
  if(next.length>100){say('Limit of 100 pins. Remove a pin first.');return false}
  pending.current=true;status('saving');const n=generation.current;
  try{
    const result=await review(remote,version.current,next);
    if(n!==generation.current)return false;
    version.current=result.base;setPins(next);status('saved');say('');return true;
  }catch{
    if(n===generation.current){status('failed');say('Not saved. Reload the latest comments before retrying.')}
    return false;
  }finally{if(n===generation.current)pending.current=false}
 }
 function edit(p:Pin){setPick(p);setText(p.body);say('');show(false)}
 function dismiss(){setPick(undefined);setText('');show(true);button.current?.focus({preventScroll:true})}
 function toggle(){if(pending.current)return;if(open&&pick&&text.trim()!==pick.body.trim()){say('Save or cancel your current comment first.');return}setOpen(v=>!v);setPick(undefined);setDrag(undefined);setText('');show(true);say('')}
 useEffect(()=>{target(button.current?.closest<HTMLElement>(roots)||null)},[]);
 useEffect(()=>{setPins(remote?[]:memory.get(identity)||[]);setOpen(false);setPick(undefined);setDrag(undefined);setText('');say('')},[identity]);
 useEffect(()=>{
  if(!host)return;
  const keys=(e:KeyboardEvent)=>{
   if(e.defaultPrevented||host.offsetWidth===0)return;
   if((e.metaKey||e.ctrlKey)&&e.key==='.'&&(host.contains(document.activeElement)||host.matches(':hover'))){
    e.preventDefault();e.stopPropagation();start();
   }else if(open&&e.key==='Escape'&&host.contains(e.target as Node)){
    e.preventDefault();e.stopPropagation();if(pick)dismiss();else toggle()
   }
  };
  window.addEventListener('keydown',keys,true);return()=>window.removeEventListener('keydown',keys,true)
 },[host,open,pick]);
 useEffect(()=>{
  if(!host||!open)return;
  let active:{el:Element;pin:Pin;pointer:number;a:number;b:number;cell?:Element;last?:Element}|undefined;
  let frame=0;
  const update=()=>{if(!frame)frame=requestAnimationFrame(()=>{frame=0;bump(t=>t+1)})};
  const down=(e:PointerEvent)=>{
   if(pending.current||e.button!==0||!(e.target instanceof Element)||e.target.closest(ignored)&&!e.target.closest('.workbook-grid [data-cell]'))return;
   const el=e.target.closest(areas);
   if(!el||!host.contains(el))return;
   e.preventDefault();e.stopPropagation();
   if(pick&&text.trim()!==pick.body.trim()){say('Save or close the current comment first.');return}
   const [a,b]=coords(el,e);
   const cell=e.target.closest('[data-pin-cell],[data-cell],td')||undefined;
   const label=pinLabel(el,e.target,view);
   const pin:Pin={...locate(host,el,view),label,rect:box(a,b,a,b),quote:cell?.textContent?.trim().slice(0,240)||'',body:'',id:0};
   active={el,pin,pointer:e.pointerId,a,b,cell};setDrag(pin);show(false);setPick(undefined);
   if(el.hasPointerCapture?.(e.pointerId)===false)try{el.setPointerCapture(e.pointerId)}catch{}
  };
  function motion(e:PointerEvent){
   if(!active||active.pointer!==e.pointerId)return;
   const {el,pin,a,b,cell}=active,[x,y]=coords(el,e);
   let rect=box(a,b,x,y),label=pin.label;
   if(cell){
    const end=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-pin-cell],[data-cell],td');
    const last=end&&el.contains(end)?end:cell;
    active.last=last;
    const first=cell.getBoundingClientRect(),final=last.getBoundingClientRect(),parent=el.getBoundingClientRect();
    rect=box(clamp((Math.min(first.left,final.left)-parent.left)/parent.width),clamp((Math.min(first.top,final.top)-parent.top)/parent.height),clamp((Math.max(first.right,final.right)-parent.left)/parent.width),clamp((Math.max(first.bottom,final.bottom)-parent.top)/parent.height));
    if(last!==cell)label+=':'+(last.getAttribute('data-pin-cell')||last.getAttribute('data-cell')||'range');
   }
   e.stopPropagation();e.preventDefault();
   return {...pin,rect,label}
  }
  function move(e:PointerEvent){const p=motion(e);if(p)setDrag(p)}
  function up(e:PointerEvent){
   const p=motion(e);if(!p||!active)return;
   const {el,cell,last}=active;active=undefined;setDrag(undefined);
   const found=cell?gridAnchor(cell,last):boxAnchor(el,anchor(el,p));
   edit({...p,...(found?{anchor:found}:{}),...(revision?{revision}:{})});
  }
  function cancel(){active=undefined;setDrag(undefined);show(true)}
  const block=(e:MouseEvent)=>{if(e.target instanceof Element&&e.target.closest(areas)&&!e.target.closest('.pin-layer')&&(!e.target.closest(ignored)||e.target.closest('.workbook-grid [data-cell]'))){e.preventDefault();e.stopPropagation()}};
  host.addEventListener('click',block,true);
  host.classList.add('annotating-file');
  host.addEventListener('pointerdown',down,true);host.addEventListener('pointermove',move,true);host.addEventListener('pointerup',up,true);host.addEventListener('pointercancel',cancel,true);
  window.addEventListener('scroll',update,true);window.addEventListener('resize',update);
  const resize=new ResizeObserver(update);resize.observe(host);
  const observer=new MutationObserver(items=>{if(items.some(item=>!(item.target as Element).closest?.('.pin-layer')))update()});
  observer.observe(host,{childList:true,subtree:true,attributes:true,attributeFilter:['aria-pressed','data-zoom','viewBox','data-pin-view','data-text']});
  return()=>{host.removeEventListener('click',block,true);host.classList.remove('annotating-file');host.removeEventListener('pointerdown',down,true);host.removeEventListener('pointermove',move,true);host.removeEventListener('pointerup',up,true);host.removeEventListener('pointercancel',cancel,true);window.removeEventListener('scroll',update,true);window.removeEventListener('resize',update);observer.disconnect();resize.disconnect();cancelAnimationFrame(frame)}
 },[open,host,identity,view,pick,text,revision]);
 const elements=host&&open?Array.from(host.querySelectorAll(areas)):[];
 const places=new Map<Pin,Place>();
 function resolve(p:Pin):Place{
  const a=p.anchor;
  if(!host||!a)return {state:p.revision&&revision&&p.revision!==revision?'detached':'legacy'};
  if(a.kind==='cell'){
   const table=Array.from(host.querySelectorAll('.workbook-grid table')).find(t=>t.getAttribute('aria-label')===a.sheet),rows=table&&sheetRows.get(table);
   if(!table||!rows)return {state:'away'};
   const found=findCell(rows,a);if(!found)return {state:'detached'};
   // The existing label, naming the cell where the comment is now.
   const label=p.label.replace(/\b[A-Z]{1,3}\d{1,7}\b/g,ref=>ref===a.cell?found.cell:ref===a.end&&found.end?found.end:ref),first=table.querySelector(`[data-pin-cell="${found.cell}"]`)?.closest('td');
   const moved=cellLabel(a,found);
   if(!first)return {state:'away',label,moved};
   const last=(found.end&&table.querySelector(`[data-pin-cell="${found.end}"]`)?.closest('td'))||first;
   const r1=first.getBoundingClientRect(),r2=last.getBoundingClientRect(),left=Math.min(r1.left,r2.left),top=Math.min(r1.top,r2.top);
   return {state:'placed',el:table,b:{left,top,width:Math.max(r1.right,r2.right)-left,height:Math.max(r1.bottom,r2.bottom)-top},label,moved};
  }
  const painted=(el:Element|null|undefined)=>{const root=el&&textRoot(el);return root&&root.textContent?textModel(root):undefined};
  const place=(el:Element,model:TextModel,hint?:number)=>{
   const local=findQuote([model.text],{...a,page:1,start:hint??a.start});
   const b=local&&rangeBox(model,local.start,local.end);
   return b?{state:'placed' as const,el,b}:undefined;
  };
  if(a.page){
   const pages=Array.from(host.querySelectorAll('.pdf-page'));if(!pages.length)return {state:'away'};
   const full=documentText.get(pages[0].closest('.pdf-scroll')!);
   if(full){
    const found=searchDocument(full.pages,a);
    if(!found)return {state:full.complete?'detached':'away'};
    const el=host.querySelector(`.pdf-page[data-page="${found.page}"]`),model=painted(el);
    return el&&model&&place(el,model,found.start)||{state:'away'};
   }
   const models=pages.map(painted),found=findQuote(models.map(m=>m?.text??''),a);
   if(!found)return {state:models.every(Boolean)?'detached':'away'};
   return place(pages[found.page-1],models[found.page-1]!,found.start)||{state:'away'};
  }
  const el=elements[p.which],model=el&&locate(host,el,view).surface===p.surface?painted(el):undefined;
  if(!el||!model)return {state:'away'};
  return place(el,model)||{state:'detached'};
 }
 function placeOf(p:Pin){let place=places.get(p);if(!place)places.set(p,place=resolve(p));return place}
 function at(p:Pin){
  if(!host)return;
  const place=placeOf(p);
  let el:Element,b:Box;
  // A detached comment (its text or row is gone) is not drawn on other text; it stays in the comment list.
  if(place.state==='placed'){el=place.el;b=place.b}
  else if(place.state==='legacy'){
   const saved=elements[p.which];
   if(!saved||!saved.getClientRects().length||locate(host,saved,view).surface!==p.surface)return;
   el=saved;b=anchor(saved,p);
  }else return;
  const outer=host.getBoundingClientRect(),clip=el.closest('.local-scroll,.review-scroll,.workbook-grid,.pdf-scroll,.file-document,.pm-frame')?.getBoundingClientRect()||outer;
  const x=Math.min(b.left+b.width,outer.right-13),y=b.top;
  if(b.left>clip.right||x<clip.left||x>clip.right+1||y<clip.top-1||y>clip.bottom)return;
  return {b,x,y,outer}
 }
 async function save(){
  if(!text.trim()||!pick||pending.current)return;
  const id=pick.id||Math.max(sequence.current,...pins.map(p=>p.id),0)+1;
  sequence.current=id;
  const item={...pick,id,body:text.trim()};
  if(await write(pick.id?pins.map(p=>p.id===id?item:p):[...pins,item]))dismiss()
 }
 const location=pick&&at(pick);
 const width=pick?Math.min(window.innerWidth*.94,318):0;
 const rightRoom=!!location&&location.x+width+22<=innerWidth;
 const leftRoom=!!location&&location.b.left-width-18>location.outer.left;
 const left=location?(rightRoom?location.x+15:leftRoom?location.b.left-width-12:location.x-width/2):host?.getBoundingClientRect().right??width;
 const top=location?(rightRoom||leftRoom?location.y-19:location.y>120?location.y-64:location.y+location.b.height+38):80;
 const summary=[name,...pins.map((p,i)=>{
  const r=p.rect,percent=(n:number)=>Math.round(n*100)+'%',place=open?placeOf(p):undefined,shown=place?.moved||place?.label||p.label,quote=pinQuote(p);
  const label=shown.startsWith(name+' · ')?shown.slice(name.length+3):shown;
  const point=' at '+percent(r.left)+' across, '+percent(r.top)+' down'+(r.width||r.height?' ('+percent(r.width)+' × '+percent(r.height)+')':'');
  return (i+1)+'. '+label+(quote?' “'+quote+'”':point)+(place?.state==='detached'?' (not found in the current file)':'')+' — '+p.body;
 })].join('\n');
 const title='Annotate ('+(/Mac/.test(navigator.platform)?'⌘.':'Ctrl+.')+')';
 function start(){
  const sel=window.getSelection();
  if(!host||open||!sel||sel.isCollapsed||!sel.rangeCount){toggle();return}
  const range=sel.getRangeAt(0),target=range.startContainer.parentElement;
  const el=target?.closest(areas);
  if(!el||!target||!host.contains(el)||!el.contains(range.endContainer)||target.closest(ignored)){toggle();return}
  const a=range.getBoundingClientRect(),base=el.getBoundingClientRect();
  if(!a.width||!base.width||!base.height){toggle();return}
  const rect=box(clamp((a.left-base.left)/base.width),clamp((a.top-base.top)/base.height),clamp((a.right-base.left)/base.width),clamp((a.bottom-base.top)/base.height));
  const quote=sel.toString().trim().slice(0,240),found=selectionAnchor(el,range);
  toggle();edit({...locate(host,el,view),label:pinLabel(el,target,view),rect,quote,body:'',id:0,...(found?{anchor:found}:{}),...(revision?{revision}:{})});sel.removeAllRanges();
 }

 return <>
 <button className="file-feedback" ref={button} type="button" aria-label="Annotate" title={title} aria-keyshortcuts="Meta+. Control+." aria-pressed={open} onMouseDown={e=>{if(!window.getSelection()?.isCollapsed)e.preventDefault()}} onClick={start}><MessageSquarePlus size={16} aria-hidden/>{pins.length>0&&<sup>{pins.length}</sup>}</button>
 {host&&open&&createPortal(<div className="pin-layer" data-frame={tick}>
  {[...pins.filter(p=>p.id!==pick?.id),...(pick?[pick]:[]),...(drag?[drag]:[])].map(p=>{
   const pos=at(p);if(!pos)return null;
   const {b,x,y}=pos;
   return <React.Fragment key={p.id}>
   <div className="pin-bound" style={b}/>
   <button type="button" className="pin-number" title={p.body||'New comment'} aria-label={'Comment '+(p.id?pins.indexOf(pins.find(n=>n.id===p.id)!)+1:pins.length+1)} style={{left:x,top:y}} onClick={()=>{if(!pick||text===pick.body)edit(p)}}>{p.id?pins.findIndex(n=>n.id===p.id)+1:pins.length+1}</button>
   </React.Fragment>
  })}
  {pick?<div className="pin-input" role="group" aria-label={pick.label} style={{left:Math.max(8,Math.min(innerWidth-width-8,left)),top:Math.max(36,Math.min(innerHeight-54,top))}}>
  {sync==='failed'?<button type="button" className="pin-quote" onClick={()=>{say('');reload(v=>v+1);if(pick.id)setPick({...pick,id:0})}}>Not saved · Reload comments</button>:(notice||pick.quote||pinQuote(pick))&&<small className="pin-quote">{notice||pick.quote||pinQuote(pick)}</small>}<input autoFocus aria-label="Add a comment" placeholder="Add a comment…" value={text} maxLength={1000} onInput={e=>setText(e.currentTarget.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();save()}}}/>
  <button type="button" aria-label="Save comment" title="Save comment" disabled={!text.trim()||sync==='saving'||sync==='loading'||sync==='failed'} onClick={save}><ArrowUp size={16}/></button>
  <button type="button" aria-label="Cancel comment" title="Cancel comment" onClick={dismiss}><X size={15}/></button>
  </div>:!drag&&<div className="pin-tray">
    <button type="button" aria-expanded={list} onClick={()=>show(!list)}>{pins.length?pins.length+' comment'+(pins.length===1?'':'s'):'Click or drag to comment'}</button>
    {list&&<><small role="status">{sync==='saved'?(remote?.kind==='personal'?'Private · This device':'Private · Frappe'):sync==='saving'?'Saving…':sync==='loading'?'Loading comments…':sync==='failed'?'Sync unavailable. Changes were not saved.':'Private to this preview session'}</small>{sync==='failed'&&<button type="button" onClick={()=>{say('');reload(v=>v+1)}}>Reload comments</button>}
    {pins.map((p,i)=><div className="pin-row" key={p.id}><button type="button" title="Edit comment" onClick={()=>edit(p)}><b>{i+1} · {placeOf(p).label||p.label}</b>{p.body}</button>
    <button type="button" aria-label={'Remove comment '+(i+1)} disabled={sync==='loading'||sync==='saving'||sync==='failed'} onClick={()=>write(pins.filter(v=>v.id!==p.id))}><Trash2 size={14}/></button></div>)}
    {pins.length>0&&<div className="pin-controls">
     <button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(summary);say('Copied')}catch{say('Could not copy comments')}}}><Copy size={14}/> Copy</button>
     {insert&&<button type="button" onClick={async()=>{try{const outcome=await insert(summary);if(outcome===true)toggle();else say(typeof outcome==='string'?outcome:'Cannot add to this message. Check the message length.')}catch{say('Could not add these comments. Nothing was sent.')}}}>{insertLabel}</button>}
    </div>}</>}
    {notice&&<small role="status">{notice}</small>}
  </div>}
 </div>,host)}
 </>
}

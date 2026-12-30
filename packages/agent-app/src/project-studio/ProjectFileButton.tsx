import React,{useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {invoke} from '../renderer/bridge';
import {BuildPreview,useReveal,deckInstructions,deckJson,sheetJson,downloadDeck} from './Authoring';
import {calculateGrid,workbook} from '../enterprise/draft-math';
import './personal-files.css';

type Kind='doc'|'sheet'|'slides'|'note';
type Version={at:string;body:string;label:string};
type Comment={at:string;text:string;version?:number};
type PersonalFile={id:string;kind:Kind;title:string;body:string;versions:Version[];comments:Comment[];chatId?:string};
const labels:Record<Kind,string>={doc:'Word document',sheet:'Excel workbook',slides:'PowerPoint deck',note:'Note'};
const blank:Record<Kind,()=>string>={doc:()=>'',note:()=>'',sheet:()=>JSON.stringify(Array.from({length:4},()=>['','','',''])),slides:()=>JSON.stringify([{title:'',body:''}])};
const instructions:Record<Kind,string>={
 doc:'Return only the complete document as plain text. No markdown fences.',
 note:'Return only the complete note as plain text. No markdown fences.',
 sheet:'Return only {"cells":[["Header","Header"],["value","=SUM(B2:B3)"]]}. Every row has the same number of string cells, at most 26 columns and 200 rows. Formulas start with =. No markdown fences.',
 slides:deckInstructions,
};
const storageKey=(projectId:string)=>`muster.personalFiles.local.${projectId}`;
function load(projectId:string):PersonalFile[]{try{const v=JSON.parse(localStorage.getItem(storageKey(projectId))||'[]');return Array.isArray(v)?v:[]}catch{return []}}
function persist(projectId:string,files:PersonalFile[]){try{localStorage.setItem(storageKey(projectId),JSON.stringify(files))}catch{window.dispatchEvent(new Event('muster-file-storage-full'))}}
const now=()=>new Date().toISOString();
const stripFence=(text:string)=>text.trim().replace(/^```[a-z]*\n?|```$/g,'').trim();
export function parseAnswer(kind:Kind,text:string){
 if(kind==='doc'||kind==='note')return stripFence(text);
 const data=JSON.parse(stripFence(text));
 return kind==='sheet'?sheetJson(data?.cells):deckJson(data?.edit,data?.theme);
}
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
async function ask(file:PersonalFile,projectId:string,prompt:string,onChat:(id:string)=>void){
 let chatId=file.chatId,seen=new Set<string>();
 if(!chatId){chatId=(await invoke('chat.create',{projectId})).id;onChat(chatId)}
 else seen=new Set((await invoke('chat.timeline',{id:chatId})).items.map(i=>i.id));
 await invoke('chat.update',{id:chatId,mode:'ask',title:`${file.title} (personal file)`});
 const text=`You are helping edit a private ${labels[file.kind]} named "${file.title}". Do not use tools or write files. ${instructions[file.kind]}\n\nCurrent content:\n${file.body}\n\nRequest: ${prompt}`;
 await invoke('chat.send',{id:chatId,text,requestId:crypto.randomUUID()});
 for(let i=0;i<240;i++){
  const items=(await invoke('chat.timeline',{id:chatId})).items;
  const done=[...items].reverse().find(x=>x.kind==='assistant'&&x.status==='completed'&&x.text.trim()&&!seen.has(x.id));
  if(done)return done.text;
  await sleep(1500);
 }
 throw Error('No completed answer yet. Try again.');
}
async function download(file:PersonalFile){
 if(file.kind==='slides')return downloadDeck(file.body,file.title);
 if(file.kind==='sheet')return workbook(JSON.parse(file.body),file.title);
 const {Document,Packer,Paragraph}=await import('docx');
 const blob=await Packer.toBlob(new Document({sections:[{children:file.body.split('\n').map(t=>new Paragraph(t))}]}));
 const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=file.title+'.docx';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}

function Editor({file,onChange}:{file:PersonalFile;onChange:(body:string)=>void}){
 if(file.kind==='sheet'){
  const rows:string[][]=JSON.parse(file.body);
  const set=(r:number,c:number,v:string)=>onChange(JSON.stringify(rows.map((row,i)=>row.map((x,j)=>i===r&&j===c?v:x))));
  const values=calculateGrid(rows);
  return <div className="pf-sheet"><table className="pf-edit pf-grid"><thead><tr><th/>{rows[0].map((_,i)=><th key={i}>{String.fromCharCode(65+i)}</th>)}</tr></thead>
  <tbody>{rows.map((row,r)=><tr key={r}><th>{r+1}</th>{row.map((cell,c)=><td key={c} title={cell}><input aria-label={`Cell ${String.fromCharCode(65+c)}${r+1}`} value={cell} onChange={e=>set(r,c,e.target.value)}/>{cell.trim().startsWith('=')&&<output>{values[r][c]}</output>}</td>)}</tr>)}</tbody></table>
  <div className="pf-row"><button type="button" disabled={rows.length>=200} onClick={()=>onChange(JSON.stringify([...rows,Array(rows[0].length).fill('')]))}>+ Row</button><button type="button" disabled={rows[0].length>=26} onClick={()=>onChange(JSON.stringify(rows.map(row=>[...row,''])))}>+ Column</button></div></div>;
 }
 if(file.kind==='slides'){
  const slides:{title:string;body:string;theme?:string}[]=JSON.parse(file.body);
  const set=(i:number,k:'title'|'body',v:string)=>onChange(JSON.stringify(slides.map((s,j)=>j===i?{...s,[k]:v}:s)));
  return <div className="pf-edit"><BuildPreview body={file.body} kind="slides" step={1}/>{slides.map((s,i)=><fieldset key={i}><legend>Slide {i+1}</legend><select aria-label="Slide theme" value={s.theme||"Paper"} onChange={e=>onChange(JSON.stringify(slides.map((slide,j)=>i===j?{...slide,theme:e.target.value}:slide)))}>{["Ocean","Forest","Ink","Paper"].map(t=><option key={t}>{t}</option>)}</select><input aria-label={`Slide ${i+1} title`} value={s.title} onChange={e=>set(i,'title',e.target.value)}/><textarea aria-label={`Slide ${i+1} content`} value={s.body} onChange={e=>set(i,'body',e.target.value)}/></fieldset>)}
  <button type="button" onClick={()=>onChange(JSON.stringify([...slides,{title:'',body:'',theme:slides[0]?.theme}]))}>Add slide</button></div>;
 }
 return <textarea className="pf-edit pf-text" aria-label="File content" value={file.body} onChange={e=>onChange(e.target.value)}/>;
}

function FilePane({file,projectId,onUpdate,onClose,onTab}:{file:PersonalFile;projectId:string;onUpdate:(f:PersonalFile)=>void;onClose:()=>void;onTab:(tab:'project'|'file')=>void}){
 const [prompt,setPrompt]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[proposal,setProposal]=useState<string>(),[comment,setComment]=useState('');
 const step=useReveal(proposal);
 const latest=useRef(file);latest.current=file;
 const submit=async()=>{
  if(!prompt.trim()||busy)return;setBusy(true);setError('');setProposal(undefined);
  try{const text=await ask(file,projectId,prompt,chatId=>onUpdate({...latest.current,chatId}));setProposal(parseAnswer(file.kind,text))}
  catch(err){setError(err instanceof Error?err.message:String(err))}
  finally{setBusy(false)}
 };
 const addVersion=(body:string,label:string)=>onUpdate({...latest.current,body,versions:[...latest.current.versions,{at:now(),body,label}]});
 const previewKind=file.kind==='slides'?'slides':file.kind==='sheet'?'sheet':'text';
 return <section className="pf-panel" aria-label={file.title}>
  <div role="tablist" className="pf-tabs" aria-label="Project and file">
   <button type="button" role="tab" onClick={()=>onTab('project')}>Project</button>
   <button type="button" role="tab" onClick={()=>onTab('file')}>{file.title}</button>
  </div>
  <header className="pf-head"><input aria-label="File name" value={file.title} onChange={e=>onUpdate({...file,title:e.target.value})}/><small>{labels[file.kind]}</small>
   <button type="button" onClick={()=>void download(file).catch(err=>setError(String(err)))}>Download</button>
   <button type="button" aria-label="Close file" onClick={onClose}>×</button></header>
  <div className="pf-ask">
   <textarea aria-label="Ask about this file" placeholder="Ask the project's agent to draft or change this file" value={prompt} onChange={e=>setPrompt(e.target.value)}/>
   <button type="button" disabled={busy||proposal!==undefined} onClick={()=>void submit()}>{busy?'Waiting…':'Ask'}</button>
  </div>
  {error&&<p role="alert" className="pf-error">{error}</p>}
  {proposal!==undefined&&<div className="pf-proposal" aria-label="Proposed change"><BuildPreview body={proposal} kind={previewKind} step={step}/>
   <div className="pf-row"><button type="button" disabled={step<1} onClick={()=>{addVersion(proposal,'Applied answer');setProposal(undefined)}}>Apply</button><button type="button" onClick={()=>setProposal(undefined)}>Discard</button></div></div>}
  <fieldset className="pf-live-editor" hidden={proposal!==undefined} disabled={busy||proposal!==undefined}><Editor file={file} onChange={body=>onUpdate({...latest.current,body})}/>
  </fieldset><div className="pf-row"><button type="button" onClick={()=>addVersion(latest.current.body,'Saved')}>Save version</button></div>
  <details className="pf-versions"><summary>Versions</summary><ol>{file.versions.map((v,i)=><li key={i}>{v.label} · {new Date(v.at).toLocaleString()}
   <button type="button" aria-label={`Restore version ${i+1}`} onClick={()=>addVersion(v.body,`Restored version ${i+1}`)}>Restore</button></li>)}</ol></details>
  <div className="pf-comments"><ul>{file.comments.map((c,i)=><li key={i}>{c.text}<small> · v{c.version??1} · {new Date(c.at).toLocaleString()}</small></li>)}</ul>
   <textarea aria-label="Comment" value={comment} onChange={e=>setComment(e.target.value)}/>
   <button type="button" onClick={()=>{if(!comment.trim())return;onUpdate({...latest.current,comments:[...latest.current.comments,{at:now(),text:comment.trim(),version:file.versions.length}]});setComment('')}}>Add comment</button></div>
 </section>;
}

export function ProjectFileButton({projectId,initialFile}:{projectId:string;initialFile?:string}){
 const anchor=useRef<HTMLSpanElement>(null);
 const [storageError,storageFailure]=useState(false);
 useEffect(()=>{const failed=()=>storageFailure(true);window.addEventListener('muster-file-storage-full',failed);return()=>window.removeEventListener('muster-file-storage-full',failed)},[]);
 const [files,setFiles]=useState<PersonalFile[]>(()=>load(projectId));
 const [openId,setOpenId]=useState<string>(),[menu,setMenu]=useState(false),[host,setHost]=useState<HTMLElement|null>(null);
 useEffect(()=>{setFiles(load(projectId));setOpenId(initialFile)},[projectId,initialFile]);
 const file=files.find(f=>f.id===openId);
 useEffect(()=>{
  const article=file?anchor.current?.closest<HTMLElement>('article.pp'):null;
  if(!article)return;
  const pane=document.createElement('div');pane.className='pf-pane';
  article.appendChild(pane);article.classList.add('pf-open');article.dataset.pfTab='file';setHost(pane);
  return()=>{pane.remove();article.classList.remove('pf-open');delete article.dataset.pfTab;setHost(null)};
 },[!!file]);
 const update=(next:PersonalFile)=>setFiles(prev=>{const list=prev.map(f=>f.id===next.id?next:f);persist(projectId,list);return list});
 const create=(kind:Kind)=>{
  const body=blank[kind](),f:PersonalFile={id:crypto.randomUUID(),kind,title:`Untitled ${labels[kind]}`,body,versions:[{at:now(),body,label:'Created'}],comments:[]};
  setFiles(prev=>{const list=[...prev,f];persist(projectId,list);return list});setOpenId(f.id);setMenu(false);
 };
 const setTab=(tab:'project'|'file')=>{const article=anchor.current?.closest<HTMLElement>('article.pp');if(article)article.dataset.pfTab=tab};
 return <span className="pf-actions" ref={anchor}>
  {storageError&&<span role="alert">Local storage full. Download before closing.</span>}<span className="pf-menu-wrap"><button type="button" aria-haspopup="menu" aria-expanded={menu} onClick={()=>setMenu(!menu)}>New file</button>
   {menu&&<div role="menu" className="pf-menu" onKeyDown={e=>{if(e.key==='Escape')setMenu(false)}}>{(['doc','sheet','slides'] as Kind[]).map(k=><button key={k} type="button" role="menuitem" onClick={()=>create(k)}>{labels[k]}</button>)}</div>}</span>
  <button type="button" onClick={()=>create('note')}>Note</button>
  {files.length>0&&<select aria-label="Open saved file" value={openId??''} onChange={e=>setOpenId(e.target.value||undefined)}><option value="">My files</option>{files.map(f=><option key={f.id} value={f.id}>{f.title}</option>)}</select>}
  {file&&host&&createPortal(<FilePane key={file.id} file={file} projectId={projectId} onUpdate={update} onClose={()=>setOpenId(undefined)} onTab={setTab}/>,host)}
 </span>;
}

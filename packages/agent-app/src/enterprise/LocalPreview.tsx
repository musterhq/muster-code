import {FileFeedback} from '../renderer/components/FileFeedback';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {ChevronLeft, ChevronRight, Maximize2, Minimize2, X, ZoomIn, ZoomOut} from 'lucide-react';
import type {PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask} from 'pdfjs-dist';
import {ImageFile} from '../renderer/components/ImageFile';
import {FileTypeIcon} from '../renderer/components/FileTypeIcon';
import {HighlightedCode} from '../renderer/components/HighlightedCode';
import {codeLanguageFromPath} from '../renderer/components/codeLanguage';
import {columnName} from '../renderer/workbook-grid';
import {parseDelimited} from '../renderer/components/filePresentation';
import {Reply} from './Reply';
import {readOffice, type Block, type OfficeContent, type Sheet} from './local-office';
import '../renderer/components/file-preview.css';
import './LocalPreview.css';

type Attachment = {name:string; data:string};
type Props = {workspace?:string;insert?:(text:string)=>boolean;file:Attachment; expanded:boolean; toggle:()=>void; close:()=>void};
const failure=<p className="local-error" role="alert">This file couldn’t be previewed. It may be damaged, password-protected or too large to display.</p>;

export function LocalPreview({file,expanded,toggle,close,insert,workspace}: Props) {
  const panel=useRef<HTMLElement>(null);
  useEffect(()=>{
    const previous=document.activeElement;
    panel.current?.focus({preventScroll:true});
    return ()=>{if(previous instanceof HTMLElement&&previous.isConnected)previous.focus({preventScroll:true});};
  },[]);
  const sizeLabel=expanded?'Restore split view':'Open full width';
  return <section className="document-pane local-preview" ref={panel} tabIndex={-1} aria-label="Preview"
    onKeyDown={e=>{if(e.key==='Escape'&&!e.defaultPrevented){e.stopPropagation();close();}}}>
    <div className="document-top">
      <FileTypeIcon path={file.name} size={16}/>
      <div><h2 title={file.name}>{file.name}</h2></div>
      <FileFeedback identity={file} name={file.name} remote={workspace?{workspace,kind:'upload',reference:file.data}:undefined} insert={insert}/>
      <button type="button" className="expand-preview" aria-label={sizeLabel} title={sizeLabel} onClick={toggle}>
        {expanded?<Minimize2/>:<Maximize2/>}
      </button>
      <button type="button" title="Close preview" aria-label="Close preview" onClick={close}><X/></button>
    </div>
    <Contents key={file.name} file={file}/>
  </section>;
}

function Contents({file}: {file:Attachment}) {
  const ext=file.name.split('.').at(-1)?.toLowerCase()??'';
  const [source,setSource]=useState(false);
  const value=useMemo(()=>{
    try{
      if(!file.data||file.data.length>Math.ceil(5242880/3)*4)return;
      const raw=atob(file.data);
      if(raw.length>5242880)return;
      const bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
      if(['png','jpeg','jpg','webp'].includes(ext)){
        const mime='image/'+(ext==='jpg'?'jpeg':ext);
        return {kind:'image' as const,asset:{mime,size:bytes.length,width:0,height:0,dataUrl:'data:'+mime+';base64,'+file.data}};
      }
      if(ext==='pdf')return {kind:'pdf' as const,bytes};
      if(['docx','xlsx','pptx'].includes(ext))return {kind:'office' as const,bytes};
      const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
      if(text.includes('\0'))return;
      return {kind:'text' as const,text};
    }catch{return;}
  },[file,ext]);
  const table=useMemo(()=>{
    if(value?.kind!=='text'||!['csv','tsv'].includes(ext))return;
    try{return {name:file.name,...parseDelimited(value.text,ext==='csv'?',':'\t')};}catch{return;}
  },[value,ext,file.name]);
  if(!value)return failure;
  if(value.kind==='pdf')return <Pdf bytes={value.bytes}/>;
  if(value.kind==='office')return <Office bytes={value.bytes} ext={ext}/>;
  if(value.kind==='image')return <ImageFile asset={value.asset} name={file.name}/>;
  const formatted=ext==='md'||!!table;
  return <>
    {formatted&&<div className="file-view-switch">
      <button type="button" aria-label={source?'View preview':'View source'} onClick={()=>setSource(!source)}>
        {source?'Preview':'Source'}
      </button>
    </div>}
    {!source&&table?<Grid sheet={table}/>:<div key={String(source)} className="local-scroll" tabIndex={0}>
      {ext==='md'&&!source?<Reply text={value.text} hosts={[]} onOpen={()=>{}}/>:
        <pre className="local-text"><HighlightedCode source={value.text} language={codeLanguageFromPath(file.name)}/></pre>}
    </div>}
  </>;
}

function Pages({index,total,change,unit,children}:{
  index:number;total:number;change:(n:number)=>void;unit:'slide'|'page';children?:React.ReactNode;
}){
  return <div className="pdf-nav">
    <button type="button" aria-label={'Previous '+unit} disabled={!index} onClick={()=>change(index-1)}><ChevronLeft/></button>
    <span aria-live="polite">{unit==='page'?'Page':'Slide'} {index+1} of {total}</span>
    <button type="button" aria-label={'Next '+unit} disabled={index+1>=total} onClick={()=>change(index+1)}><ChevronRight/></button>
    {children}
  </div>;
}

function Pdf({bytes}:{bytes:Uint8Array<ArrayBuffer>}){
  const canvas=useRef<HTMLCanvasElement>(null);
  const [pdf,setPdf]=useState<PDFDocumentProxy>(),[failed,fail]=useState(false);
  const [index,change]=useState(0),[zoom,setZoom]=useState(100);
  useEffect(()=>{
    let live=true,task:PDFDocumentLoadingTask|undefined;
    void import('pdfjs-dist').then(async lib=>{
      if(!live)return;
      lib.GlobalWorkerOptions.workerSrc=new URL('../renderer/pdf.worker.mjs',window.location.href).href;
      task=lib.getDocument({data:bytes.slice(),disableAutoFetch:true,useSystemFonts:true,maxImageSize:16777216});
      task.onPassword=()=>{if(live)fail(true);void task?.destroy();};
      const doc=await task.promise;
      if(live)setPdf(doc);
    }).catch(()=>{if(live)fail(true);});
    return ()=>{live=false;void task?.destroy();};
  },[bytes]);
  useEffect(()=>{
    if(!pdf)return;
    let live=true,render:RenderTask|undefined;
    void pdf.getPage(index+1).then(async page=>{
      const node=canvas.current;
      if(!node||!live)return;
      const base=page.getViewport({scale:1});
      const scale=Math.min(1800/base.width,4000/base.height,Math.sqrt(4000000/(base.width*base.height)));
      const viewport=page.getViewport({scale});
      node.width=Math.ceil(viewport.width);node.height=Math.ceil(viewport.height);
      render=page.render({canvas:node,viewport});
      await render.promise;
    }).catch(()=>{if(live)fail(true);});
    return ()=>{live=false;render?.cancel();};
  },[pdf,index]);
  if(failed)return failure;
  if(!pdf)return <p role="status">Opening PDF…</p>;
  return <>
    <Pages index={index} total={pdf.numPages} change={change} unit="page">
      <button type="button" aria-label="Zoom out" disabled={zoom<=100} onClick={()=>setZoom(zoom-50)}><ZoomOut/></button>
      <button type="button" aria-label="Fit to width" onClick={()=>setZoom(100)}>{zoom===100?'Fit':zoom+'%'}</button>
      <button type="button" aria-label="Zoom in" disabled={zoom>=250} onClick={()=>setZoom(zoom+50)}><ZoomIn/></button>
    </Pages>
    <div key={index} className="print-scroll local-scroll" data-zoom={zoom} tabIndex={0}>
      <canvas ref={canvas} aria-label={'Page '+(index+1)}/>
    </div>
  </>;
}

function Office({bytes,ext}:{bytes:Uint8Array<ArrayBuffer>;ext:string}){
  const [doc,setDoc]=useState<OfficeContent|null>(),[index,change]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    void readOffice(bytes,ext,controller.signal).then(value=>{if(!controller.signal.aborted)setDoc(value);},
      ()=>{if(!controller.signal.aborted)setDoc(null);});
    return ()=>controller.abort();
  },[bytes,ext]);
  if(doc===null)return failure;
  if(!doc)return <p role="status">Opening document…</p>;
  return <>
    <div className="local-note">{doc.kind==='book'?'Saved cell values · Formulas aren’t recalculated.':'Content preview · Layout and charts may differ from the original.'}</div>
    {doc.kind==='book'?<>
      <Grid key={index} sheet={doc.sheets[index]}/>
      <div className="local-tabs" role="group" aria-label="Worksheets">{doc.sheets.map((sheet,i)=>
        <button type="button" key={i} aria-pressed={index===i} onClick={()=>change(i)}>{sheet.name}</button>)}</div>
    </>:<>
      {doc.kind==='deck'&&<Pages index={index} total={doc.pages.length} change={change} unit="slide"/>}
      <div className="local-scroll local-paper" tabIndex={0} key={index}>
        <div className="document-page" data-deck={doc.kind==='deck'}>
          {doc.pages[index].length?doc.pages[index].map((block,i)=><OfficeBlock key={i} block={block}/>):'No readable text or pictures on this page.'}
        </div>
      </div>
    </>}
  </>;
}

function OfficeBlock({block}:{block:Block}){
  if(block.kind==='image')return <img src={block.src} alt="Embedded picture" loading="lazy"/>;
  if(block.kind==='table')return <div className="local-table"><table><tbody>{block.rows.map((row,r)=>
    <tr key={r}>{row.map((cell,c)=><td key={c}>{cell}</td>)}</tr>)}</tbody></table></div>;
  return block.kind==='heading'?<h3>{block.text}</h3>:<p>{block.text}</p>;
}

function Grid({sheet}:{sheet:Sheet}){
  const [index,change]=useState(0);
  const columns=useMemo(()=>Array.from({length:sheet.rows.reduce((n,row)=>Math.max(n,row.length),0)},(_,i)=>columnName(i)),[sheet]);
  const count=Math.min(100,Math.max(1,Math.floor(2000/Math.max(1,columns.length)))),start=index*count;
  const total=Math.ceil(sheet.rows.length/count);
  return <>
    {sheet.limited&&<div role="status" className="local-note">This sheet exceeds the preview limit. Some rows or columns are hidden.</div>}
    {total>1&&<Pages index={index} total={total} change={change} unit="page"/>}
    <div className="local-scroll local-grid" key={index} tabIndex={0}>
      {!columns.length?<p>This worksheet is empty.</p>:<table aria-label={sheet.name}>
        <thead><tr><th/>{columns.map(c=><th key={c} scope="col">{c}</th>)}</tr></thead>
        <tbody>{Array.from({length:Math.min(count,sheet.rows.length-start)},(_,i)=>
          <tr key={i}><th scope="row">{start+i+1}</th>{columns.map((c,j)=><td key={c} data-pin-cell={c+(start+i+1)}>{sheet.rows[start+i]?.[j]}</td>)}</tr>)}</tbody>
      </table>}
    </div>
  </>;
}

import React,{useEffect,useState} from 'react';
import {MousePointer2} from 'lucide-react';
import {calculateGrid,address} from '../enterprise/draft-math';
import './authoring.css';

export type Slide={title:string;body:string;theme?:string};
export const themes={Ocean:['102F45','B2E8EF'],Forest:['12372C','D2F5D0'],Ink:['1E1E28','E5D9FF'],Paper:['FAF8F3','18273B']};
export const deckInstructions='For a slide deck return only {"theme":"Ocean","edit":[{"title":"Slide heading","body":"Concise slide content"}]}. Choose one theme Ocean, Forest, Ink, Paper. Return 1 to 20 slides. No markdown fences.';
export function deckJson(edit:unknown,theme:unknown){
 if(!Array.isArray(edit)||!edit.length||edit.length>20||!edit.every(s=>typeof s?.title==='string'&&typeof s?.body==='string'&&s.title.trim()&&s.title.length<=180&&s.body.length<=2000))throw Error('Invalid slides');
 const choice=typeof theme==='string'&&Object.hasOwn(themes,theme)?theme:'Ocean';
 return JSON.stringify(edit.map(({title,body})=>({title,body,theme:choice})));
}
export function sheetJson(data:unknown){
 if(!Array.isArray(data)||!data.length||data.length>200||!data.every(r=>Array.isArray(r)&&r.length>0&&r.length<=26&&r.length===data[0].length&&r.every(c=>typeof c==='string'&&c.length<=1000)))throw Error('Invalid cells');
 if(calculateGrid(data).some(r=>r.includes('#CHECK!')))throw Error('Check formulas');
 return JSON.stringify(data);
}
export function useReveal(content:string|undefined){
 const [state,set]=useState({content:'',step:1});
 const motion=!!content&&typeof window.matchMedia==='function'&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches;
 useEffect(()=>{
  if(!content||!motion)return;
  let id=0,start=performance.now(),last=0;
  const tick=(t:number)=>{
   const step=Math.min(1,(t-start)/Math.min(6000,900+content.length*4));
   if(t-last>40||step===1){set({content,step});last=t}
   if(step<1)id=requestAnimationFrame(tick);
  };
  id=requestAnimationFrame(tick);return()=>cancelAnimationFrame(id);
 },[content,motion]);
 return !motion?1:state.content===content?state.step:0;
}
export function TypingPointer(){return <MousePointer2 className="writing-pointer" size={19} fill="#161619" stroke="#fff" aria-label="Preview cursor"/>}
export function Deck({body,step=1}:{body:string;step?:number}){
 const slides:Slide[]=JSON.parse(body);
 const visible=Math.max(1,Math.ceil(step*slides.length));
 return <div className="studio-deck">{slides.slice(0,visible).map((s,i)=>{
 const theme=s.theme&&Object.hasOwn(themes,s.theme)?s.theme as keyof typeof themes:'Paper';
 const [bg,ink]=themes[theme],fraction=Math.min(1,Math.max(0,step*slides.length-i));
 return <section key={i} data-slide={i} style={{color:'#'+ink,backgroundColor:'#'+bg}} ref={el=>{if(el&&fraction<1&&i===visible-1)el.scrollIntoView?.({block:'nearest'})}}>
 <small>{theme} · {i+1} / {slides.length}</small><h2>{s.title.slice(0,Math.ceil(s.title.length*fraction*4))}</h2>
 <p>{s.body.slice(0,Math.ceil(s.body.length*Math.max(0,(fraction-.25)/.75)))}{fraction<1&&<TypingPointer/>}</p></section>})}</div>
}
export function BuildPreview({body,kind,step}:{body:string;kind:string;step:number}){
 if(kind==='slides')return <Deck body={body} step={step}/>;
 if(kind!=='sheet')return <div className="studio-prose">{body.slice(0,Math.ceil(body.length*step))}{step<1&&<TypingPointer/>}</div>;
 const rows:string[][]=JSON.parse(body),cols=rows[0].length,last=Math.max(0,Math.ceil(rows.length*cols*step)-1);
 const values=calculateGrid(rows);
 return <div className="studio-build"><div className="studio-formula">{address(Math.floor(last/cols),last%cols)}　ƒx　{rows[Math.floor(last/cols)][last%cols]}</div>
 <table><tbody>{rows.map((row,r)=><tr key={r}>{row.map((cell,c)=>{const i=r*cols+c;return <td key={c} title={cell} ref={el=>{if(el&&i===last&&step<1)el.scrollIntoView?.({block:'nearest',inline:'nearest'})}}>{i<=last?values[r][c]:''}{i===last&&step<1&&<TypingPointer/>}</td>})}</tr>)}</tbody></table></div>
}
export async function downloadDeck(body:string,title:string){
 const {default:Pptx}=await import('pptxgenjs');
 const ppt=new Pptx();ppt.layout='LAYOUT_WIDE';
 for(const s of JSON.parse(body) as Slide[]){
 const theme=s.theme&&Object.hasOwn(themes,s.theme)?s.theme as keyof typeof themes:'Paper';
 const [bg,color]=themes[theme];const slide=ppt.addSlide();slide.background={color:bg};
 slide.addText(s.title,{x:.75,y:.75,w:11.8,h:1.7,fontSize:34,bold:true,color,fit:'shrink'});
 slide.addText(s.body,{x:.75,y:2.55,w:11.8,h:4.2,fontSize:21,color,fit:'shrink',valign:'top'});
 }
 await ppt.writeFile({fileName:title+'.pptx'});
}

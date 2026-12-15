import React, {useId, useLayoutEffect, useRef, useState} from 'react';
import {ArrowUpFromLine, Box, ClipboardList, FileText, GitBranch, Inbox, ListChecks, PackageCheck, Play, SearchCheck, Send, Settings2, Sparkles} from 'lucide-react';
import './inline-workflow.css';

interface Step {id:string; label:string; decision:boolean}
interface Edge {from:number; to:number; label:string}
interface Workflow {steps:Step[]; edges:Edge[]; fork:number; vertical:boolean}

/** Only restyle an unambiguous chain, optionally ending in a two-way fork and a return.
 * Mermaid validates the original first. Styles, subgraphs, arbitrary shapes and links stay in Mermaid. */
export function inlineWorkflow(source:string):Workflow | null {
  if(source.length>1800) return null;
  const header=/^\s*(?:graph|flowchart)\s+(LR|TD|TB)\s*(?:;|\n)/.exec(source);
  if(!header) return null;
  const steps:Step[]=[], edges:Edge[]=[];
  for(const line of source.slice(header[0].length).split(/[;\n]/)) {
    if(!line.trim()) continue;
    let previous=-1;
    for(const part of line.split('-->')) {
      const match=/^\s*(?:\|([\w -]{1,8})\|\s*)?([A-Za-z][\w]*)(?:\[([\p{L}\p{N} ?._-]{1,16})\]|\{([\p{L}\p{N} ?._-]{1,16})\})?\s*$/u.exec(part);
      if(!match || (match[1] && previous<0)) return null;
      const [,edgeLabel,id,box,diamond]=match;
      const label=(box??diamond??id).trim();
      if(!label || label.length>16 || (diamond && label.length>14)) return null;
      let index=steps.findIndex(step=>step.id===id);
      if(index<0) {index=steps.length;steps.push({id,label,decision:!!diamond});}
      else if(box || diamond) return null;
      if(previous>=0) edges.push({from:previous,to:index,label:edgeLabel??''});
      previous=index;
    }
  }
  if(steps.length<3 || steps.length>6) return null;
  const fork=steps.findIndex(step=>step.decision);
  if(fork>=0 && (fork!==steps.length-3 || steps.slice(fork+1).some(step=>step.decision))) return null;
  if(fork>=0 && steps.slice(fork+1).some(step=>step.label.length>12)) return null;
  const forward=edges.filter(e=>e.to>e.from);
  if(forward.length!==steps.length-1 || forward.some((e,i)=>e.to!==i+1 || e.from!==(fork>=0?Math.min(i,fork):i) || (e.label && e.from!==fork))) return null;
  const rest=edges.filter(e=>e.to<=e.from);
  if(rest.length>1 || rest.some(e=>fork<1 || e.from!==steps.length-1 || e.to>=fork || e.label)) return null;
  return {steps,edges,fork,vertical:header[1]!=='LR'};
}

const colors=['--file-blue','--file-green','--file-yellow','--file-purple','--file-teal','--pink'];
function glyph(step:Step,index:number) {
  if(step.decision) return GitBranch;
  const label=step.label.toLowerCase();
  if(/request|input|receive|intake/.test(label)) return Inbox;
  if(/plan|queue|list/.test(label)) return ClipboardList;
  if(/run|execute|start/.test(label)) return Play;
  if(/review|check|verify|test/.test(label)) return SearchCheck;
  if(/count|audit/.test(label)) return ListChecks;
  if(/send|dispatch/.test(label)) return Send;
  if(/publish|deploy|release/.test(label)) return ArrowUpFromLine;
  return [FileText,Settings2,Box,Sparkles,PackageCheck,Send][index];
}

export function InlineWorkflow({graph,onExpand}:{graph:Workflow;onExpand:()=>void}) {
  const ref=useRef<HTMLButtonElement>(null);
  const [width,setWidth]=useState(0);
  const marker=useId().replace(/:/g,'');
  useLayoutEffect(()=>{
    const host=ref.current!;
    const measure=()=>setWidth(Math.round(host.getBoundingClientRect().width));
    measure();
    const observer=new ResizeObserver(measure);
    observer.observe(host);
    return ()=>observer.disconnect();
  },[]);
  const {steps,edges,fork}=graph;
  const columns=steps.length-(fork>=0?1:0);
  // A row only fits when there is room for every caption as well as the arrows.
  const cell=Math.max(108,...steps.map(step=>step.label.length*10+16));
  const vertical=graph.vertical || width<columns*cell;
  const branched=fork>=0;
  const height=vertical?columns*94+(branched?36:0):branched?256:128;
  const radius=vertical?21:25;
  const stepWidth=Math.min(180,width/columns);
  function position(i:number) {
    const branch=branched && i>fork;
    if(vertical) return {x:branch?width*(i===fork+1 ? .27 : .73):width/2,y:42+(branch?fork+1:i)*94+(branch?36:0)};
    return {x:width/2+((branch?fork+1:i)-(columns-1)/2)*stepWidth,y:branch?(i===fork+1?42:156):branched?100:48};
  }
  const description=edges.map(e=>[steps[e.from].label,e.label,steps[e.to].label].filter(Boolean).join(' → ')).join('. ');
  return <button type="button" ref={ref} className="rich-viewport inline-workflow" aria-label={`Expand workflow. ${description}`} onClick={onExpand}>
    <span className="rich-stage">
      {width>0 && <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
        <defs><marker id={marker} markerWidth="8" markerHeight="10" refX="6" refY="5" orient="auto" markerUnits="userSpaceOnUse">
          <path d="M1 1 L5 5 L1 9" stroke="var(--text-dim)" fill="none" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.5"/>
        </marker></defs>
        {edges.map(({from,to,label})=>{
          const a=position(from),b=position(to),back=to<from,split=from===fork;
          let path:string;
          if(back) {
            path=vertical
              ? `M${a.x+radius+6} ${a.y} H${width-24} Q${width-12} ${a.y} ${width-12} ${a.y-12} V${b.y+12} Q${width-12} ${b.y} ${width-24} ${b.y} H${b.x+radius+8}`
              : `M${a.x} ${a.y+59} V223 Q${a.x} 235 ${a.x-12} 235 H${b.x+12} Q${b.x} 235 ${b.x} 223 V${b.y+62}`;
          } else if(vertical) {
            path=split?`M${a.x} ${a.y+53} C${a.x} ${a.y+77} ${b.x} ${b.y-65} ${b.x} ${b.y-radius-7}`:`M${a.x} ${a.y+52} V${b.y-radius-6}`;
          } else {
            const mid=(a.x+b.x)/2;
            path=`M${a.x+radius+9} ${a.y} C${mid} ${a.y} ${mid} ${b.y} ${b.x-radius-9} ${b.y}`;
          }
          return <g key={to} data-return={back||undefined}>
            <path d={path} fill="none" stroke="var(--text-faint)" strokeWidth="1.4" markerEnd={`url(#${marker})`} strokeDasharray={back?'4 5':undefined}/>
            {label && <text x={vertical?b.x:(a.x+b.x)/2} y={vertical?b.y-52:(a.y+b.y)/2+(to===fork+1?-12:21)} textAnchor="middle" className="workflow-edge-label">{label}</text>}
          </g>;
        })}
        {steps.map((step,i)=>{
          const {x,y}=position(i),Icon=glyph(step,i);
          return <g className="node" key={step.id} transform={`translate(${x} ${y})`} color={`var(${colors[i]})`}>
            <circle r={radius} fill="currentColor" fillOpacity=".13"/>
            <Icon x={-12} y={-12} size={24} strokeWidth={1.8}/>
            <text className="nodeLabel" y={radius+22} textAnchor="middle">{step.label}</text>
          </g>;
        })}
      </svg>}
    </span>
  </button>;
}

import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {check} from './dom-check.ts';
import {applyThemeTokens, MUSTER_DARK, MUSTER_LIGHT} from '../src/shared/theme';
import type {TimelineItem} from '../src/shared/protocol';
import '../src/renderer/styles.css';
import {MessageBody} from '../src/renderer/components/MessageBody';
import {TurnHeader} from '../src/renderer/components/TurnStatus';
import {ActivityGroup} from '../src/renderer/components/ActivityGroup';
import {activitySummary} from '../src/renderer/components/activityGrouping';

const params = new URLSearchParams(location.search);
const html = document.documentElement;
html.dataset.theme = params.get('theme') ?? 'light';
applyThemeTokens(html, html.dataset.theme === 'dark' ? MUSTER_DARK : MUSTER_LIGHT);
const items: TimelineItem[] = ['cat report.md','ls','npm test','npm run build'].map((command,i)=>({
  id:String(i), chatId:'demo', kind:'tool', createdAt:'', text:'', status:i===3?'failed':'completed',
  data:{type:'commandExecution',command,...(i===0?{commandActions:[{type:'read',path:'report.md'}]}:{})},
}));
function Reply({width}:{width:number}) {
  const [open,setOpen]=useState(false);
  const summary=activitySummary(items);
  return <section style={{width,minWidth:0,flexShrink:0}}>
    <TurnHeader durationMs={98000} open={open} onToggle={()=>setOpen(!open)} summary={summary.detail} failed={summary.failed}/>
    {open && <ActivityGroup items={items}/>}
    <MessageBody text={'The build failed during review. The release is on hold.\n\n```mermaid\nflowchart LR\n A[Request] --> B[Plan changes] --> C[Run checks] --> D[Review build] --> E[Publish]\n```'}/>
  </section>;
}
const wait = async (fn:()=>unknown) => {
  const end=performance.now()+12000;
  while(!fn()) { if(performance.now()>end) throw Error(String(fn)); await new Promise(requestAnimationFrame); }
};
async function run() {
  createRoot(document.getElementById('root')!).render(<main style={{display:'flex',flexWrap:'wrap',gap:60,padding:40,background:'var(--bg)',height:'100%'}}>
    <Reply width={340}/><Reply width={720}/>
  </main>);
  await wait(()=>document.querySelectorAll('.rich-stage svg').length===2);
  const el=(selector:string)=>document.querySelector<HTMLElement>(selector)!;
  const errors:string[]=[];
  if(params.get('mode')!=='capture') {
    // Spec: MUS-SPEC-21-930A (docs/spec/clauses/21-visuals-and-artifacts.md#mus-spec-21-930a)
    await check('Wide diagrams stay readable in a split chat',async()=>{
      const frame=el('.rich-viewport');
      if(frame.scrollWidth<=frame.clientWidth) throw Error('Diagram shrunk to '+frame.clientWidth);
      frame.scrollLeft=frame.scrollWidth;
      if(!frame.scrollLeft) throw Error('Cannot reach the last node');
      el('button[aria-label="Fit diagram"]').click();
      await wait(()=>frame.scrollWidth<=frame.clientWidth);
      el('button[aria-label="Actual size"]').click();
      await wait(()=>frame.scrollWidth>frame.clientWidth);
      el('[aria-label="Show code"]').click();
      await wait(()=>el('.rich-source')?.textContent?.includes('Publish'));
      el('[aria-label="Show diagram"]').click();
      await wait(()=>el('.rich-viewport'));
      el('.rich-viewport').click();
      await wait(()=>el('.rich-full'));
      el('.rich-full [aria-label="Zoom in"]').click();
      document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));
      await wait(()=>!el('.rich-full'));
    }).catch(e=>errors.push(String(e)));
    // Spec: MUS-SPEC-02-931A (docs/spec/clauses/02-turns-streaming-and-queue.md#mus-spec-02-931a)
    await check('Folded work keeps the failure count visible',async()=>{
      for(const selector of ['.turn-worked','.activity-summary']) {
        const button=el(selector);
        const count=Array.from(button.querySelectorAll('span')).find(s=>s.textContent?.includes('1 failed'));
        if(!count || count.scrollWidth>count.clientWidth || count.getBoundingClientRect().right>button.getBoundingClientRect().right) throw Error('Hidden failure in '+selector);
        button.click();
        await wait(()=>button.getAttribute('aria-expanded')==='true');
      }
      await wait(()=>document.querySelectorAll('.tool-row-card').length===4);
    }).catch(e=>errors.push(String(e)));
  }
  return {ok:!errors.length,errors};
}
(globalThis as any).testResult=run().catch(e=>({ok:false,error:String(e)}));

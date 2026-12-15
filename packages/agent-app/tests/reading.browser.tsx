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
    <MessageBody text={'The build failed during review. The release is on hold.\n\n```mermaid\nflowchart LR\n A[Request] --> B[Plan changes] --> C[Run checks] --> D[Review build] --> E[Publish]\n classDef finish fill:#247;\n class E finish;\n```'}/>
  </section>;
}
const wait = async (fn:()=>unknown) => {
  const end=performance.now()+12000;
  while(!fn()) { if(performance.now()>end) throw Error(String(fn)); await new Promise(requestAnimationFrame); }
};
async function run() {
  createRoot(document.getElementById('root')!).render(<main style={{display:'flex',flexWrap:'wrap',gap:60,padding:40,background:'var(--bg)',height:'100%'}}>
    <Reply width={340}/><section id="workflow" style={{width:660}}>
      <MessageBody text={'```mermaid\nflowchart LR\n A[Receive] --> B[Count orders] --> C{Verified?}\n C -->|Yes| D[Ship orders]\n C -->|No| E[Review]\n E --> B\n```'}/>
    </section>
    <section id="steps" style={{width:620}}>
      <MessageBody text={'```mermaid\nflowchart LR\n A[Request] --> B[Plan] --> C[Execute] --> D[Review]\n```'}/>
    </section>
    <section id="comparison" style={{width:600}}>
      <MessageBody text={'Here are the order counts.\n\n```chart\n{"type":"bar","title":"Order counts","x":"batch","y":"orders","data":[{"batch":"A","orders":3},{"batch":"B","orders":5},{"batch":"C","orders":2},{"batch":"D","orders":0}]}\n```'}/>
    </section>
    <section id="trials" style={{width:320}}>
      <MessageBody text={'| Build | Open |\n|---|---:|\n| Main | 1200 |\n\n```chart\n{"type":"line","x":"Trial","y":"Time","data":[{"Trial":1,"Time":330},{"Trial":2,"Time":348},{"Trial":3,"Time":335}]}\n```'}/>
    </section>
  </main>);
  await wait(()=>document.querySelectorAll('.rich-stage > svg').length===3);
  const el=(selector:string)=>document.querySelector<HTMLElement>(selector)!;
  const errors:string[]=[];
  if(params.get('mode')!=='capture') {
    // Spec: MUS-SPEC-21-956A (docs/spec/clauses/21-visuals-and-artifacts.md#mus-spec-21-956a)
    await check('bar values read directly in the reply and keep exact proportions after resizing',async()=>{
      const host=el('#comparison');
      await wait(()=>host.querySelector('[data-ready=true] svg'));
      const card=getComputedStyle(el('#comparison .rich-block'));
      if(parseFloat(card.borderTopWidth) || card.backgroundColor!=='rgba(0, 0, 0, 0)') throw Error('Chart still has a card');
      const header=el('#comparison .rich-head');
      if(matchMedia('(hover:hover)').matches && !host.matches(':hover') && getComputedStyle(header).opacity!=='0') throw Error('Toolbar still visible at rest');
      for(const width of [600,320]){
        host.style.width=width+'px';
        await wait(()=>Math.abs(Number(el('#comparison svg[data-bars]')?.getAttribute('width'))-el('#comparison .rich-chart-canvas').clientWidth)<2);
        const svg=el('#comparison svg[data-bars]');
        const bars=[...svg.querySelectorAll('rect')].map(bar=>bar.getBoundingClientRect().width);
        if(bars.length!==4 || Math.abs(bars[0]/bars[1]-.6)>.005 || Math.abs(bars[2]/bars[1]-.4)>.005 || bars[3]!==0) throw Error('Wrong proportions '+bars);
        if([...svg.querySelectorAll('text')].map(text=>text.textContent).join()!=='A,3,B,5,C,2,D,0') throw Error('Missing data labels');
        if(svg.getBoundingClientRect().right>host.getBoundingClientRect().right+1) throw Error('Overflow');
      }
      const radios=host.querySelectorAll<HTMLButtonElement>('[role=radio]');
      radios[1].focus();radios[1].click();
      await wait(()=>host.querySelector('tbody')?.textContent==='A3B5C2D0');
      radios[0].click();await wait(()=>host.querySelector('svg[data-bars]'));
      el('#comparison [aria-label="Full screen"]').click();
      await wait(()=>el('.rich-full .rich-chart-canvas[data-ready=true] svg'));
      el('.rich-full [aria-label="Close full screen"]').click();
      await wait(()=>!el('.rich-full'));
    }).catch(e=>errors.push(String(e)));
    // Spec: MUS-SPEC-21-964A (docs/spec/clauses/21-visuals-and-artifacts.md#mus-spec-21-964a)
    await check('chart data stays inline and table controls clear the headings',async()=>{
      const host=el('#trials');
      await wait(()=>host.querySelector('[data-ready=true] svg'));
      el('#trials [aria-label="Copy table"]').focus();
      const problems:string[]=[];
      if(el('#trials .md-table-toolbar').getBoundingClientRect().top < el('#trials .md-table table').getBoundingClientRect().bottom-1) problems.push('toolbar covers data');
      const ticks=[...host.querySelectorAll('.role-axis-label text')].map(t=>t.textContent);
      if(!ticks.includes('2') || ticks.some(t=>/^1[.]5$/.test(t??''))) problems.push('trial labels '+ticks);
      const radios=host.querySelectorAll<HTMLButtonElement>('[role=radio]');
      radios[1].click();
      await wait(()=>host.querySelector('.rich-table tbody')?.textContent==='133023483335');
      const frame=getComputedStyle(el('#trials .rich-block'));
      if(parseFloat(frame.borderTopWidth) || frame.backgroundColor!=='rgba(0, 0, 0, 0)') problems.push('data card');
      if(getComputedStyle(el('#trials .rich-table td:last-child')).textAlign!=='right') problems.push('unaligned values');
      radios[0].click();
      await wait(()=>host.querySelector('[data-ready=true] svg'));
      if(problems.length) throw Error(problems.join(', '));
    }).catch(e=>errors.push(String(e)));
    // Spec: MUS-SPEC-21-947A (docs/spec/clauses/21-visuals-and-artifacts.md#mus-spec-21-947a)
    await check('a short workflow reflows in a split without losing a step or its original',async()=>{
      const section=el('#steps'), frame=el('#steps .rich-viewport');
      const icons=frame.querySelectorAll('g.node svg');
      if(icons.length!==4 || new Set([...icons].map(icon=>getComputedStyle(icon).color)).size<3) throw Error('Expected distinct colored steps');
      if(parseFloat(getComputedStyle(el('#steps .rich-block')).borderTopWidth)) throw Error('Heavy card');
      for(const id of ['#steps','#workflow']) {
        const host=el(id), before=host.style.width;
        host.style.width='320px';
        await wait(()=>el(id+' .rich-stage > svg').getAttribute('width')==='320');
        const rect=host.getBoundingClientRect();
        for(const label of host.querySelectorAll('.nodeLabel')) {
          const box=label.getBoundingClientRect();
          if(box.left<rect.left || box.right>rect.right || box.height<12) throw Error('Clipped '+label.textContent);
        }
        host.style.width=before;
        await wait(()=>el(id+' .rich-stage > svg').getAttribute('width')===String(host.clientWidth));
      }
      const graph=el('#workflow .rich-viewport');
      if(!graph.textContent?.includes('Yes') || !graph.textContent.includes('No') || !graph.querySelector('[data-return]')) throw Error('Lost a branch or return path');
      el('#steps [aria-label="Show code"]').click();
      await wait(()=>section.querySelector('.rich-source')?.textContent?.includes('A[Request] --> B[Plan]'));
      el('#steps [aria-label="Show diagram"]').click();
      await wait(()=>section.querySelector('.rich-viewport'));
    }).catch(e=>errors.push(String(e)));
    // Spec: MUS-SPEC-21-946B (docs/spec/clauses/21-visuals-and-artifacts.md#mus-spec-21-946b)
    await check('the complete order workflow fits inline with readable labels',async()=>{
      const frame=el('#workflow .rich-viewport');
      if(frame.scrollWidth>frame.clientWidth) throw Error(`Drawing ${frame.scrollWidth}px exceeds ${frame.clientWidth}px`);
      const nodes=Array.from(frame.querySelectorAll<SVGGElement>('g.node'));
      if(nodes.length!==5) throw Error('Expected all five workflow nodes');
      const bounds=frame.getBoundingClientRect();
      for(const node of nodes) {
        const box=node.getBoundingClientRect();
        if(box.left<bounds.left-1 || box.right>bounds.right+1 || box.bottom>bounds.bottom+1) throw Error('Clipped '+node.textContent);
        const label=node.querySelector('.nodeLabel')!;
        if(parseFloat(getComputedStyle(label).fontSize)*node.getScreenCTM()!.a<12) throw Error('Tiny label '+node.textContent);
      }
      const shape=(name:string)=>nodes.find(n=>n.textContent?.includes(name))!.querySelector('circle,rect,polygon,path')!;
      if(getComputedStyle(shape('Verified')).fill===getComputedStyle(shape('Receive')).fill) throw Error('Decision has no distinct fill');
      frame.click();
      await wait(()=>el('.rich-full .rich-stage svg'));
      el('.rich-full [aria-label="Close full screen"]').click();
      await wait(()=>!el('.rich-full'));
    }).catch(e=>errors.push(String(e)));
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

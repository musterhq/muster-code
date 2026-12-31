/** #1245: a long chat opens on its latest page; scrolling up loads older pages silently, keeping the reading position. */
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {setTimeout as delay} from 'node:timers/promises';
import {check} from './dom-check';
const require=createRequire(import.meta.url);
const {window}=require('linkedom').parseHTML('<html><body><div id="root"></div></body></html>');
window.innerWidth=1000;window.innerHeight=800;(window.document as any).oninput=null;(window as any).getSelection=()=>({anchorNode:null,anchorOffset:0,focusNode:null,focusOffset:0,rangeCount:0});// React only wires native input events when the document advertises them.
Object.assign(globalThis,{window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,localStorage:{getItem(){return null;},setItem(){}},requestAnimationFrame:(cb:any)=>setTimeout(cb,0),cancelAnimationFrame:clearTimeout,ResizeObserver:class{observe(){}unobserve(){}disconnect(){}}});
class Highlight extends Set<any>{constructor(...ranges:any[]){super(ranges);}}
Object.assign(globalThis,{Highlight,CSS:{highlights:new Map<string,Highlight>()},MutationObserver:window.MutationObserver});
window.document.createRange=()=>({setStart(node:any,offset:number){(this as any).node=node;(this as any).start=offset;},setEnd(_node:any,offset:number){(this as any).end=offset;},toString(){return (this as any).node.nodeValue.slice((this as any).start,(this as any).end);}}) as any;
// Every row is 70 px tall in a 350 px view; scrolling dispatches a scroll event as a browser would.
Object.defineProperty(window.HTMLElement.prototype,'clientHeight',{get(){return 350;}});
Object.defineProperty(window.HTMLElement.prototype,'scrollHeight',{get(){return Number.parseFloat(this.querySelector('.timeline-inner')?.style.height||'350');}});
Object.defineProperty(window.HTMLElement.prototype,'offsetHeight',{get(){return this.classList.contains('timeline-row')?70:350;}});
Object.defineProperty(window.HTMLElement.prototype,'offsetWidth',{get(){return 800;}});
window.HTMLElement.prototype.getBoundingClientRect=function(){return{height:this.classList.contains('timeline-row')?70:350,width:800,top:0,left:0,bottom:350,right:800};};
window.HTMLElement.prototype.scrollTo=function({top}:any){this.scrollTop=Math.max(0,Math.min(top,this.scrollHeight-this.clientHeight));queueMicrotask(()=>this.dispatchEvent(new window.Event('scroll')));};
const React=await import('react');const {createRoot}=await import('react-dom/client');
const {Timeline}=await import('../src/renderer/components/ChatView');
const {summarizeOlderTurns}=await import('../src/renderer/components/timeline-navigation-model');
const at='2026-09-19T10:00:00Z';
const row=(n:number):any=>({id:`m${n}`,chatId:'long',kind:n%2?'assistant':'user',text:`message ${n}`,createdAt:at});
const range=(from:number,to:number)=>Array.from({length:to-from},(_,i)=>row(from+i));
const errors:unknown[]=[];const root=createRoot(document.getElementById('root')!,{onUncaughtError:error=>errors.push(error)});
const until=async(ok:()=>unknown,ms=3000)=>{for(let t=0;t<ms&&!ok();t+=10)await delay(10);};
const requests:Array<boolean|undefined>=[];
let items=range(700,1000),earlier:'more'|'loading'|'error'|undefined='more';
const render=()=>root.render(<Timeline chatId="long" items={items} earlier={earlier} onEarlier={async all=>{requests.push(all);return true;}}/>);
render();
const scroller=()=>document.querySelector<HTMLElement>('.timeline')!;
await until(()=>document.querySelector('[data-item-id="m999"]'));
assert.deepEqual(errors,[]);

// Spec: MUS-SPEC-20-1245C (docs/spec/clauses/20-performance.md#mus-spec-20-1245c)
await check('scrolling to the top of a long chat loads the next page silently and keeps the reading position',async()=>{
  assert.equal(requests.length,0,'opening at the latest page asks for nothing older while the reader is at the bottom');
  // The reader scrolls up to the oldest loaded message.
  const el=scroller();el.scrollTop=100;el.dispatchEvent(new window.Event('scroll'));
  await until(()=>requests.length);
  assert.deepEqual(requests,[undefined],'one page is asked for, not the whole history');
  const extras=Array.from(el.querySelector('.timeline-inner')!.children).filter((node:any)=>!node.dataset.itemId).map((node:any)=>node.className);
  assert.deepEqual(extras,[],'no indicator, row or button is added to the transcript: only messages');
  const anchor=Array.from(document.querySelectorAll<HTMLElement>('.timeline-row[data-item-id]')).find(node=>{const top=Number(/translateY\((\d+)px\)/.exec(node.style.transform)?.[1]);return top+70>100;})!.dataset.itemId!;
  // The page arrives: 300 older rows above.
  earlier='loading';render();await delay(20);
  items=[...range(400,700),...items];earlier='more';render();
  await until(()=>el.scrollTop>1000);
  const shown=Array.from(document.querySelectorAll<HTMLElement>('.timeline-row[data-item-id]')).map(node=>node.dataset.itemId);
  assert.ok(el.scrollTop>300*60,`the view moved down by the new rows' height (scrollTop ${el.scrollTop})`);
  assert.ok(shown.includes(anchor),`the message the reader was on (${anchor}) is still on screen`);
  assert.ok(!shown.includes('m400'),'the new oldest rows are above the view, not under the reader');
  assert.equal(requests.length,1,'no second page until the reader scrolls up again');
  assert.ok(!/New activity/.test(document.querySelector('.jump-latest')?.textContent??''),'older rows loading above are not announced as new activity');
});

// Spec: MUS-SPEC-20-1245D (docs/spec/clauses/20-performance.md#mus-spec-20-1245d)
await check('Find in a long chat loads the rest of its history',async()=>{
  document.querySelector<HTMLButtonElement>('button[aria-label="Find in conversation"]')!.click();
  await until(()=>document.querySelector('input[aria-label="Find in conversation"]'));
  const input=document.querySelector<HTMLInputElement>('input[aria-label="Find in conversation"]')!;
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value')!.set!.call(input,'message 3');input.dispatchEvent(new window.Event('input',{bubbles:true}));
  await until(()=>requests.includes(true));
  assert.equal(requests.at(-1),true,'Find asks for every older row at once');
  items=[...range(0,400),...items];earlier=undefined;render();
  await until(()=>/of 111$/.test(document.querySelector('.timeline-search-count')?.textContent??''));
  assert.match(document.querySelector('.timeline-search-count')?.textContent??'',/of 111$/,'matches count the whole history (message 3, 30–39, 300–399)');
});

// Spec: MUS-SPEC-20-1245F (docs/spec/clauses/20-performance.md#mus-spec-20-1245f)
await check('the turn list of a long chat lists every turn, and a turn above the loaded page opens there',async()=>{
  const ticks=()=>Array.from(document.querySelectorAll<HTMLElement>('.turn-tick')).map(node=>node.getAttribute('aria-label'));
  // Home and End in the rail show its first and last turns.
  const press=async(key:string)=>{
    const tick=document.querySelector<HTMLElement>('.turn-tick[tabindex="0"]')!;
    const event=new window.Event('keydown',{bubbles:true});Object.defineProperty(event,'key',{value:key});tick.dispatchEvent(event);
    const want=key==='Home'?'Turn 1: message 0':'Turn 500: message 998';
    await until(()=>ticks().includes(want));
    return ticks();
  };
  // The whole chat, as it opened before #1245.
  root.render(<Timeline key="whole" chatId="whole" items={range(0,1000)}/>);
  await until(()=>ticks().length);
  const whole={first:await press('Home'),last:await press('End')};
  assert.equal(whole.first[0],'Turn 1: message 0');assert.equal(whole.last.at(-1),'Turn 500: message 998');
  // The latest page, with the older turns read on their own.
  const asked:Array<boolean|undefined>=[];
  let pageItems=range(700,1000),pageEarlier:'more'|undefined='more';
  const older=summarizeOlderTurns(range(0,700).filter(item=>item.kind==='user'),Object.fromEntries(range(0,700).filter(item=>item.kind==='user').map(item=>[item.id,`message ${Number(item.id.slice(1))+1}`])));
  const show=()=>root.render(<Timeline key="page" chatId="page" items={pageItems} earlier={pageEarlier} olderTurns={pageEarlier?older:undefined} onEarlier={async all=>{asked.push(all);return true;}}/>);
  show();
  await until(()=>document.querySelector('[data-item-id="m999"]'));
  await until(()=>ticks().length);
  assert.deepEqual({first:await press('Home'),last:await press('End')},whole,'the rail lists the same turns, numbered from the first message of the chat');
  await press('Home');
  document.querySelector<HTMLElement>('.turn-tick[aria-label="Turn 1: message 0"]')!.click();
  await until(()=>asked.includes(true));
  assert.deepEqual(asked,[true],'opening a turn above the loaded page asks for the rest of the history');
  pageItems=range(0,1000);pageEarlier=undefined;show();
  await until(()=>document.querySelector('[data-item-id="m0"]'));
  assert.ok(document.querySelector('[data-item-id="m0"]'),'the transcript opens at that turn once its rows arrive');
});
assert.deepEqual(errors,[]);
process.exit(0);

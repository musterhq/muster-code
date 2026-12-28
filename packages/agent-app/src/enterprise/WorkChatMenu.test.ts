import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';
// @ts-expect-error The shared headless browser locator is plain JavaScript.
import {headlessChromePath} from '../../tests/a11y-sim-1294-driver.mjs';

const chrome=headlessChromePath();
// Spec: MUS-SPEC-15-1163C (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1163c)
test('Managed chat menus act on the chosen row and recover failed changes',
  {skip:chrome?false:'Set MUSTER_SIM_CHROME to a headless Chromium shell'},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'work-menu-'));
  try {
    await build({bundle:true,jsx:'automatic',outfile:join(dir,'app.js'),define:{'process.env.NODE_ENV':'"production"'},
      stdin:{resolveDir:import.meta.dirname,loader:'tsx',contents:`
        import React,{useState} from 'react';
        import {createRoot} from 'react-dom/client';
        import {WorkChatMenu} from './WorkChatMenu';
        import './entry.css';
        import './Workspace.css';
        window.requestAnimationFrame=fn=>setTimeout(()=>fn(performance.now()),16);
        window.cancelAnimationFrame=clearTimeout;
        const calls=[];let rename=0, archive=0;
        function App(){
          const [title,setTitle]=useState('Shipping'),[archived,setArchived]=useState(false),[pinned,setPinned]=useState(false);
          const [unread,setUnread]=useState(false),[snoozed,setSnoozed]=useState(false);
          return <nav className="conversation-list">
            <WorkChatMenu title="Shipping" onOpen={()=>calls.push('other')}/>
            <WorkChatMenu title={title} archived={archived} pinned={pinned}
              unread={unread} snoozed={snoozed} onToggleUnread={()=>setUnread(!unread)} onSnooze={()=>setSnoozed(!snoozed)}
              onCopyId={()=>calls.push('id')} onCopyMarkdown={()=>calls.push('markdown')}
              onOpen={()=>calls.push('chosen')} onNewChat={()=>calls.push('new')}
              onCopyTitle={()=>calls.push(title)} onPin={()=>setPinned(!pinned)}
              onRename={async value=>{if(!rename++)throw Error('secret');setTitle(value);}}
              onArchive={async()=>{if(!archive++)throw Error('secret');setArchived(!archived);}}/>
          </nav>;
        }
        createRoot(document.getElementById('root')).render(<App/>);
        const tick=()=>new Promise(resolve=>setTimeout(resolve,180));
        const key=(el,key,extra={})=>el.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...extra}));
        const rows=()=>document.querySelectorAll('.work-chat-row');
        const item=label=>[...document.querySelectorAll('[role=menuitem]')].find(el=>el.textContent.trim()===label);
        const popup=async()=>{rows()[1].querySelector('[aria-haspopup=menu]').click();await tick();};
        const choose=async name=>{if(!item(name))throw Error('Missing '+name);item(name).click();await tick();};
        const finish=result=>document.body.textContent=JSON.stringify(result);
        (async()=>{
          await tick();
          const button=rows()[1].querySelector('button[title="Shipping"]');
          button.dispatchEvent(new MouseEvent('contextmenu',{clientX:110,clientY:65,bubbles:true,cancelable:true}));
          await tick();
          const present=!!item('Open')&&!!item('Pin')&&!item('Copy chat link');
          key(document.activeElement,'Escape');await tick();
          const escape=!document.querySelector('[role=menu]')&&document.activeElement===button;
          key(button,'F10',{shiftKey:true});await tick();await choose('Rename…');
          const input=document.querySelector('[aria-label="Chat title"]');
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Revised');
          input.dispatchEvent(new Event('input',{bubbles:true}));await tick();
          key(input,'Enter');await tick();
          const recovered=input.isConnected&&input.value==='Revised'&&!!document.querySelector('[role=alert]');
          key(input,'Enter');await tick();
          key(rows()[1].querySelector('button'),'ContextMenu');await tick();await choose('Pin');
          await popup();await choose('Unpin');
          await popup();await choose('Mark as unread');
          await popup();await choose('Mark as read');
          await popup();await choose('Snooze until new activity');
          await popup();await choose('Wake now');
          await popup();await choose('Copy chat ID');
          await popup();await choose('Copy visible messages as Markdown');
          await popup();await choose('Archive');
          const stayed=!!document.querySelector('[role=alert]')&&rows()[1].textContent.includes('Revised');
          await popup();await choose('Archive');
          await popup();await choose('Unarchive');
          await popup();await choose('Copy title');
          await popup();await choose('Open');
          await popup();await choose('New chat');
          rows()[0].querySelector('[aria-haspopup=menu]').click();await tick();
          const limited=!!item('Open')&&!item('Rename…')&&!item('Archive')&&!item('Pin')&&!item('Copy title')&&!item('Copy chat ID')&&!item('Copy visible messages as Markdown')&&!item('Mark as unread')&&!item('Snooze until new activity');
          finish({present,escape,recovered,stayed,limited,calls,private:!document.body.innerText.includes('secret')});
        })().catch(e=>finish({error:String(e)}));
      `}});
    const file=join(dir,'test.html');
    await writeFile(file,'<!doctype html><link rel="stylesheet" href="app.css"><div id="root"></div><script src="app.js"></script>');
    const dom=execFileSync(chrome,['--headless','--disable-gpu','--window-size=390,780','--virtual-time-budget=14000',
      '--user-data-dir='+join(dir,'profile'),'--dump-dom',pathToFileURL(file).href],
      {encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
    const result=dom.match(/<body[^>]*>(\{.*?\})<\/body>/)?.[1];
    assert.ok(result,'completed chat menu workflow');
    assert.deepEqual(JSON.parse(result),{present:true,escape:true,recovered:true,stayed:true,limited:true,
      calls:['id','markdown','Revised','chosen','new'],private:true});
  } finally {await rm(dir,{recursive:true,force:true});}
});

import {test} from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {execFileSync} from 'node:child_process';
// Spec: MUS-SPEC-13-1207E (docs/spec/clauses/13-muster-server.md#mus-spec-13-1207e)
test('Group discussion separates my messages from named agents with stable visual identities',async()=>{
 const outfile='dist/tests/group-bubbles.mjs';
 await build({bundle:true,platform:'node',format:'esm',packages:'external',loader:{'.css':'empty'},jsx:'automatic',outfile,stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import {renderToStaticMarkup} from 'react-dom/server';
 import {parseHTML} from 'linkedom';
 import {ChatBubble} from './src/project-studio/ChatBubble';
 import assert from 'node:assert/strict';
 const {document}=parseHTML(renderToStaticMarkup(<main>{['You','Mira','Dev','Mira','Ira'].map((name,i)=><ChatBubble key={i} name={name} mine={i===0} agent={i!==0} stamp="2026-12-30 11:04">Check &lt;script&gt;</ChatBubble>)}</main>));
 const rows=[...document.querySelectorAll('.group-bubble')];
 assert.deepEqual(rows.map(r=>r.dataset.side),['right','left','left','left','left']);
 const ids=rows.map(r=>[r.querySelector('strong')?.textContent,r.style.getPropertyValue('--speaker-hue'),r.querySelector('svg')?.outerHTML]);
 assert.deepEqual(ids[1],ids[3]);
 assert.equal(new Set([ids[1][1],ids[2][1],ids[4][1]]).size,3);
 assert.equal(new Set([ids[1][2],ids[2][2],ids[4][2]]).size,3);
 assert.equal(document.querySelector('script'),null);
 assert.equal(rows[0].querySelector('strong').textContent,'You');
 `}});
 assert.doesNotThrow(()=>execFileSync(process.execPath,[outfile],{stdio:'inherit'}));
});
test('The typing row identifies the mentioned agent and disappears on completion',async()=>{
 const outfile='dist/tests/group-typing.mjs';
 await build({bundle:true,platform:'node',packages:'external',format:'esm',jsx:'automatic',loader:{'.css':'empty'},outfile,stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import {renderToStaticMarkup} from 'react-dom/server';
 import {ChatBubble,mentionedAgent} from './src/project-studio/ChatBubble';
 import assert from 'node:assert/strict';
 const team=[{id:'dev',name:'Dev'},{id:'lead',name:'Mira'}];
 assert.equal(mentionedAgent('Please @lead check',team),'Mira');
 assert.equal(mentionedAgent('Hi @Dev!',team),'Dev');
 assert.equal(mentionedAgent('a@dev.example',team),undefined);
 assert.equal(mentionedAgent('Please @developer',team),undefined);
 const html=renderToStaticMarkup(<ChatBubble name="Mira" agent typing/>);
 assert.match(html,/aria-label="Mira is typing"/);
 assert.equal((html.match(/<i>/g)||[]).length,3);
 assert.doesNotMatch(renderToStaticMarkup(<ChatBubble name="Mira" agent>Done</ChatBubble>),/gb-typing/);
 `}});
 execFileSync(process.execPath,[outfile],{stdio:'inherit'});
});

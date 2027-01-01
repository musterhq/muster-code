import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {attributeListeners,parseLsofListen,parsePs} from '../src/runtime/listening-ports.ts';

const src=(file:string)=>pathToFileURL(join(import.meta.dirname,'../src/runtime',file)).href;
// Runs in a child that holds an inherited descriptor without close-on-exec, the way Muster's main process holds Chromium's sockets.
const PROBE=`
import {mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';
import {TerminalSessions} from ${JSON.stringify(src('terminal-sessions.ts'))};
import {spawnOwned} from ${JSON.stringify(src('owned-process.ts'))};
const list='ls /proc/$$/fd';
const dir=mkdtempSync(join(tmpdir(),'muster-fds-'));
let shell='';
const terminals=new TerminalSessions(join(dir,'terminals.json'),async()=>({cwd:dir}),event=>{if(event.type==='terminalData')shell+=event.data;},{file:'/bin/sh',args:['-c',list]});
const exited=new Promise(resolve=>{const poll=setInterval(()=>{if(terminals.running()===0){clearInterval(poll);resolve();}},20);});
await terminals.create({chatId:'chat',cols:80,rows:24});await exited;await terminals.dispose();
const child=spawnOwned('/bin/sh',['-c',list],{stdio:['ignore','pipe','pipe']});
let command='';child.stdout.on('data',chunk=>command+=chunk);
await new Promise(resolve=>child.on('close',resolve));
const fds=text=>text.split(/\\s+/).filter(Boolean).map(Number).sort((a,b)=>a-b);
rmSync(dir,{recursive:true,force:true});
process.stdout.write(JSON.stringify({shell:fds(shell),command:fds(command)}));
`;

// Spec: MUS-SPEC-10-1264A (docs/spec/clauses/10-terminal-and-processes.md#mus-spec-10-1264a)
test('a terminal shell and a started command get only stdin, stdout and stderr, never Muster’s other descriptors',{skip:process.platform!=='linux'&&'node-pty already spawns with close-on-exec outside Linux'},async()=>{
  // fd 40 is open in the probe without close-on-exec (Node marks only its low inherited descriptors), like Chromium's sockets in Muster.
  const inherited=await new Promise<string>((resolve,reject)=>{
    const child=spawn(process.execPath,['--experimental-transform-types','--disable-warning=ExperimentalWarning','--input-type=module','-e',PROBE],{stdio:['ignore','pipe','pipe',...Array<'ignore'>(37).fill('ignore'),'pipe'],timeout:30_000});
    let stdout='',stderr='';child.stdout!.on('data',chunk=>stdout+=chunk);child.stderr!.on('data',chunk=>stderr+=chunk);
    child.on('error',reject);child.on('close',code=>code===0?resolve(stdout):reject(new Error(`probe exited ${code}\n${stderr}`)));
  });
  const {shell,command}=JSON.parse(inherited) as {shell:number[];command:number[]};
  assert.deepEqual(shell,[0,1,2],'the terminal shell holds no inherited descriptor');
  assert.deepEqual(command,[0,1,2],'a started command holds no inherited descriptor');
});

// Spec: MUS-SPEC-10-1264B (docs/spec/clauses/10-terminal-and-processes.md#mus-spec-10-1264b)
test('Muster’s own debugging port is never a chat’s local server, even when a shell holds an inherited copy',()=>{
  // root 10 (Muster) listens on its debugging port; the terminal's bash (11) inherited that socket; node (100) is the user's server.
  const listeners=parseLsofListen(['p10','cmuster-agent','f60','n127.0.0.1:48203','p11','cbash','f60','n127.0.0.1:48203','p100','cnode','f21','n*:5173',''].join('\n'));
  const processes=parsePs(['   10     1    10 muster-agent','   11    10    11 bash','  100    11    11 node',''].join('\n'));
  const rows=attributeListeners({listeners,processes,cwds:new Map()},{root:10,groups:[{pgid:11,chatId:'chat',source:{kind:'terminal',id:'terminal:1'}}],workspaces:new Map(),exclude:row=>row.comm.startsWith('/opt/Muster/')});
  assert.deepEqual(rows.map(row=>[row.port,row.name,row.owner]),[[5173,'node','user']]);
});

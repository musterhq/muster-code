import assert from 'node:assert/strict';
import {test} from 'node:test';
import {ManagedSession} from '../main/enterprise/session.ts';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {build} from 'esbuild';

async function rules(){
  const dir=await mkdtemp(join(tmpdir(),'residents-'));
  try{
    const outfile=join(dir,'rules.mjs');
    await build({bundle:true,format:'esm',platform:'node',outfile,logLevel:'silent',jsx:'automatic',
      loader:{'.png':'dataurl','.webp':'dataurl','.svg':'dataurl','.woff2':'dataurl','.css':'empty'},
      stdin:{resolveDir:import.meta.dirname,loader:'ts',contents:"export {canCreateResident,residentDraftValid} from './Residents';"}});
    return await import(pathToFileURL(outfile).href) as {canCreateResident:(s:object)=>boolean;residentDraftValid:(n:string,t:string,i:string)=>boolean};
  }finally{await rm(dir,{recursive:true,force:true});}
}

const site_id='studio.example';
const uuid='3f2b8c1e-4d5a-4b6c-8d7e-9f0a1b2c3d4e';
const resident={id:'RES-1',name:'Night watch',avatar:'owl',task:'Check overnight orders',interval:'6',next_check:'2026-12-28 06:00:00',paused:false,updated:'2026-12-27 22:00:00',secret:'x'};
const space=(extra:Record<string,unknown>)=>({id:'north',name:'North',agent:true,agent_name:'Mira',...extra});

async function signedIn(mcp:boolean,homeSpace:Record<string,unknown>){
  const sent:{method:string,args:Record<string,unknown>}[]=[];
  let current=homeSpace;
  const session=new ManagedSession(async(url,init)=>{
    if(url.endsWith('.discover'))return {message:{version:1,site_id,client_id:'desktop',mcp}};
    if(url.endsWith('.get_token'))return {access_token:'fixture'};
    const body=JSON.parse(String(init.body));
    if(body.method==='initialize')return {id:body.id,result:{protocolVersion:'2025-11-25'}};
    if(body.method==='notifications/initialized')return {};
    const method=(mcp?body.params.arguments.method:url.split('/api/method/')[1]).replace('muster_enterprise.api.','');
    const args=mcp?body.params.arguments.args:body;
    const reply=(data:unknown)=>mcp?{id:body.id,result:{structuredContent:{result:data}}}:{message:data};
    sent.push({method,args});
    const home=()=>({site_id,user:'maya@studio.example',name:'Studio',workspaces:[current]});
    if(method==='home')return reply(home());
    if(method==='connect')return reply({site_id,url:current.authorize_url});
    if(method==='createResident'){current={...current,resident_remaining:0,residents:[resident,{...resident,id:'RES-2',name:args.name,avatar:args.avatar}]};return reply(home());}
    if(method==='changeResident'){current={...current,residents:[{...resident,paused:args.action==='pause'}]};return reply(home());}
    if(method==='residentTurns'||method==='residentSend')
      return reply({site_id:args.agent==='RES-1'?site_id:'other.example',rows:[{owner:'maya@studio.example',body:'hello',author:'Night watch',creation:'2026-12-28',model:'leak'}]});
    throw new Error('unexpected '+method);
  });
  const start=await session.begin('https://studio.example');
  await session.finish(new URL(start.url).searchParams.get('state')!,'code');
  return {session,sent};
}

for(const mcp of [false,true]){
  test(`24/7 agents parse from home and controls send only allowlisted fields (mcp=${mcp})`,async()=>{
    const {session,sent}=await signedIn(mcp,space({resident_limit:2,resident_remaining:5,residents:[resident]}));
    const home=await session.call('home');
    const w=home.workspaces[0]!;
    assert.equal(w.resident_limit,2);
    assert.equal(w.resident_remaining,2);
    assert.deepEqual(w.residents,[{id:'RES-1',name:'Night watch',avatar:'robot',task:'Check overnight orders',interval:'6',next_check:'2026-12-28 06:00:00',paused:false,updated:'2026-12-27 22:00:00'}]);

    const created=await session.call('createResident',{workspace:'north',name:'Morning',avatar:'cat',task:'Summarise inbox',interval:'24',user:'evil',model:'gpt'});
    assert.equal(created.workspaces[0]!.residents!.length,2);
    assert.equal(created.workspaces[0]!.resident_remaining,0);
    assert.deepEqual(sent.at(-1),{method:'createResident',args:{workspace:'north',name:'Morning',avatar:'cat',task:'Summarise inbox',interval:'24'}});

    const paused=await session.call('changeResident',{workspace:'north',agent:'RES-1',action:'pause'});
    assert.equal(paused.workspaces[0]!.residents![0]!.paused,true);
    assert.deepEqual(sent.at(-1)!.args,{workspace:'north',agent:'RES-1',action:'pause'});

    const turns=await session.call('residentTurns',{workspace:'north',agent:'RES-1'});
    assert.deepEqual(turns,{site_id,rows:[{owner:'maya@studio.example',body:'hello',author:'Night watch',creation:'2026-12-28'}]});
    await session.call('residentSend',{workspace:'north',agent:'RES-1',body:'Any news?',request_id:uuid,model:'x'});
    assert.deepEqual(sent.at(-1)!.args,{workspace:'north',agent:'RES-1',body:'Any news?',request_id:uuid});

    const count=sent.length;
    for(const args of [
      {workspace:'north',agent:'RES-1',action:'restart'},
      {workspace:'north',agent:'RES-9',action:'pause'},
    ])await assert.rejects(session.call('changeResident',args));
    for(const args of [
      {workspace:'north',name:'A',avatar:'cat',task:'t',interval:'0'},
      {workspace:'north',name:'A',avatar:'cat',task:'t',interval:'169'},
      {workspace:'north',name:'A',avatar:'../x',task:'t',interval:'2'},
      {workspace:'north',name:'A\u0007',avatar:'cat',task:'t',interval:'2'},
      {workspace:'north',name:'A',avatar:'cat',task:' ',interval:'2'},
    ])await assert.rejects(session.call('createResident',args));
    await assert.rejects(session.call('residentSend',{workspace:'north',agent:'RES-1',body:'hi',request_id:'nope'}));
    assert.equal(sent.length,count);

    session.clear();
    await assert.rejects(session.call('residentTurns',{workspace:'north',agent:'RES-1'}));
  });
}

// Spec: MUS-SPEC-15-1171D (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1171d)
test('24/7 agents stay hidden when the workspace has no allowance',async()=>{
  const {session,sent}=await signedIn(false,space({resident_limit:0,resident_remaining:3,residents:[resident]}));
  const w=(await session.call('home')).workspaces[0]!;
  assert.equal(w.resident_limit,0);
  assert.equal(w.resident_remaining,0);
  assert.deepEqual(w.residents,[]);
  await assert.rejects(session.call('residentTurns',{workspace:'north',agent:'RES-1'}));
  assert.equal(sent.filter(s=>s.method==='residentTurns').length,0);
});

test('Transcript replies from another site are discarded',async()=>{
  const {session}=await signedIn(false,space({resident_limit:2,resident_remaining:1,residents:[resident,{...resident,id:'RES-2'}]}));
  await session.call('home');
  await assert.rejects(session.call('residentTurns',{workspace:'north',agent:'RES-2'}));
});

test('Create is offered only with remaining allowance and a valid draft',async()=>{
  const {canCreateResident,residentDraftValid}=await rules();
  assert.equal(canCreateResident({resident_limit:2,resident_remaining:1,residents:[]}),true);
  assert.equal(canCreateResident({resident_limit:2,resident_remaining:0,residents:[]}),false);
  assert.equal(canCreateResident({resident_limit:1,resident_remaining:1,residents:[{} as never]}),false);
  assert.equal(canCreateResident({resident_limit:0,resident_remaining:1,residents:[]}),false);
  assert.equal(residentDraftValid('Night','Check orders','24'),true);
  assert.equal(residentDraftValid('','Check orders','24'),false);
  assert.equal(residentDraftValid('Night','Check orders','0'),false);
  assert.equal(residentDraftValid('Night','Check orders','2.5'),false);
});

// Spec: MUS-SPEC-15-1171E (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1171e)
test('Company email sign-in uses only the assigned mail host and returns to this Frappe tenant',async()=>{
  const origin='https://mail.example.test';
  const redirect='https://studio.example/api/method/frappe.integrations.doctype.connected_app.connected_app.callback/mail';
  const base=origin+'/api/method/frappe.integrations.oauth2.authorize';
  for(const [url,ok] of [[base,true],[base.replace('example.test','example.test.invalid'),false],
    [base.replace('https://','http://'),false],[origin+'/login',false]] as const){
    const authorize_url=url+'?state=test&redirect_uri='+encodeURIComponent(redirect);
    const {session}=await signedIn(false,space({email:true,mail_origin:origin,authorize_url}));
    const response=session.call('connect',{workspace:'north',service:'email'});
    if(ok)assert.equal((await response).rows[0].url,authorize_url);
    else await assert.rejects(response);
  }
});

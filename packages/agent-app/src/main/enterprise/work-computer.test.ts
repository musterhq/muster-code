import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import type {BrowserWindow} from 'electron';
import {WorkComputer} from './work-computer.ts';

// Spec: MUS-SPEC-15-1162Y (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1162y)
test('Managed computer use confirms one app read at Start and each input, and drops revoked or stale state', async () => {
  const grant = {site_id:'site',user:'employee',allowed:true};
  const scope = {workspace:'studio',conversation:randomUUID()};
  const safe = {id:randomUUID(),bundleId:'com.apple.TextEdit',name:'TextEdit',pid:902,owner:true};
  const other = {...safe,id:randomUUID(),bundleId:'com.apple.Notes',name:'Notes'};
  const calls: string[] = [], approvals: string[] = [];
  let closed=0, approve=true, owner=true, readNumber=0;
  let confirm: (()=>Promise<void>) | undefined;
  class SyntheticComputer extends WorkComputer {
    protected override launch() {
      return Object.assign(async (cmd:string,args:Record<string,unknown>)=>{
        calls.push(cmd);
        if(cmd==='work_list')return {apps:[safe,other,
          {...safe,id:randomUUID(),bundleId:'com.apple.Terminal',name:'Terminal'},
          {...safe,id:randomUUID(),owner:false}, {...safe,id:randomUUID(),hidden:true}]};
        assert.equal(args.id,safe.id);
        assert.equal(args.screenshot,undefined);
        if(cmd==='work_state')return {app:{...safe,owner},state:++readNumber,windows:[{}],
          lines:['[1] Button "Apply"','[2] TextField "Title"','[3] TextField "Password" value="secret"','[4] StaticText "token=secretvalue"','[5] StaticText '+'x'.repeat(5000)],
          controls:[{element:1,role:'Button'},{element:2,role:'TextField'}]};
        assert.equal(args.state,readNumber);
        if(cmd==='work_press')assert.equal(args.element,1);
        else {assert.equal(cmd,'work_set');assert.equal(args.element,2);assert.equal(args.value,'Review budget');}
        return {done:true};
      },{generation:()=>1,close:()=>{closed++;}});
    }
    protected override async confirm(title:string,detail:string) {
      approvals.push(title+' '+detail);await confirm?.();return approve;
    }
  }
  const win={isDestroyed:()=>false,isVisible:()=>true,isFocused:()=>true,isMinimized:()=>false} as BrowserWindow;
  const computer=new SyntheticComputer(async()=>({...grant}),'/test/muster-computer',win);
  const run=(action:string,args:Record<string,string>={})=>computer.run({...scope,action,...args});
  const list=async()=>{
    const value=await run('list',{purpose:'Prepare a budget'});
    assert.ok('apps' in value);assert.deepEqual(value.apps,[{id:safe.id,name:'TextEdit'},{id:other.id,name:'Notes'}]);
    assert.doesNotMatch(JSON.stringify(value),/pid|bundleId|owner|Terminal/);
  };
  const read=async()=>{
    const value=await run('read',{id:safe.id});
    assert.ok('text' in value);assert.ok(value.text.length<=3000);
    assert.match(value.text,/\[1\] Button "Apply"/);
    assert.doesNotMatch(value.text,/Password|secret|902|bundleId/);
    return {id:value.id,state:value.state};
  };
  approve=false;await assert.rejects(list());assert.deepEqual(calls,['work_list']);
  approve=true;await list();
  assert.match(approvals.at(-1)!,/Prepare a budget/);
  assert.match(approvals.at(-1)!,/Notes/);
  const count=approvals.length;
  const first=await read();
  assert.ok(approvals.at(-1)?.includes('TextEdit'));
  assert.equal(approvals.length,count);
  await assert.rejects(run('read',{id:safe.id}));
  await assert.rejects(run('read',{id:other.id}));
  await assert.rejects(run('click',{...first,element:'3'}));
  await assert.rejects(run('click',{...first,element:'1',app:'Terminal'}));
  await assert.rejects(run('screenshot',first));
  await assert.rejects(run('press_key',{...first,keys:'cmd+s'}));
  await assert.rejects(run('set_value',{...first,element:'2',value:'token=secretvalue'}));
  assert.deepEqual(await run('click',{...first,element:'1'}),{done:true});
  assert.match(approvals.at(-1)!,/Apply/);
  await assert.rejects(run('click',{...first,element:'1'}));
  assert.deepEqual(calls,['work_list','work_list','work_state','work_press']);
  await list();const second=await read();
  await assert.rejects(run('set_value',{...first,element:'2',value:'Review budget'}));
  assert.deepEqual(await run('set_value',{...second,element:'2',value:'Review budget'}),{done:true});
  assert.match(approvals.at(-1)!,/Review budget/);
  await assert.rejects(run('read',{id:safe.id,conversation:randomUUID()}));
  await list();grant.user='other';await assert.rejects(run('read',{id:safe.id}));
  assert.ok(closed>0);
  await list();owner=false;await assert.rejects(read());owner=true;
  await list();const third=await read();
  confirm=async()=>{grant.allowed=false;};
  await assert.rejects(run('click',{...third,element:'1'}));
  grant.allowed=true;confirm=undefined;
  await list();const fourth=await read();
  const before=closed;
  confirm=async()=>{await run('stop');};
  await assert.rejects(run('click',{...fourth,element:'1'}));
  assert.ok(closed>before);assert.equal(calls.filter(cmd=>cmd==='work_press').length,1);
  await assert.rejects(run('read',{id:safe.id}));
  computer.clear();
});

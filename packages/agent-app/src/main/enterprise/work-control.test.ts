import {test} from 'node:test';
import assert from 'node:assert/strict';
import {WorkControl} from './work-control.ts';

// Spec: MUS-SPEC-15-11620B (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-11620b)
test('A stale pane cannot stop a new chat or apply a proposal twice',async()=>{
  const events:string[]=[];
  const native={clear(){}, async run(args:Record<string,string>){
    events.push(args.action);
    if(args.action==='list')return {apps:[{name:'Notes',id:'selected'},{name:'Pages',id:'other'}]};
    assert.equal(args.id,'selected');
    if(args.action==='read')return {id:args.id,state:'bounded',name:'Notes',text:'[2] Button Save'};
    assert.equal(args.element,'2');
    return {done:true};
  }};
  const api={async planComputer(){return {action:'click',element:2,summary:'Save'};}};
  const control=new WorkControl(native as never,api as never);
  const current={workspace:'work',conversation:'room',request_id:'new'};
  control.offer('work','room','new','Notes','Save my note');
  await control.run({...current,action:'stop',request_id:'old'});
  await control.run({...current,action:'start'});
  const args={...current,state:'bounded'};
  await assert.rejects(control.run({...args,action:'apply'}));
  await control.run({...args,action:'plan'});
  await assert.rejects(control.run({...args,action:'apply',conversation:'another'}));
  await control.run({...args,action:'apply',element:'500'});
  await assert.rejects(control.run({...args,action:'apply'}));
  assert.deepEqual(events,['list','read','click']);
});

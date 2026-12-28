import {fireEvent,render,screen} from '@testing-library/react-native';
import {GroupThread} from '../src/components/GroupThread';
import type {MobileItem} from '../src/shared';

const root={id:'root',kind:'assistant',text:'Delegate this',createdAt:new Date().toISOString(),groupRequestId:'g1'} as MobileItem;
const items=[root,{id:'a1',kind:'assistant',text:'I will inspect it.',createdAt:new Date().toISOString(),groupRequestId:'g1',agentName:'Mira',agentMemberId:'mira',groupStage:'delegate'},{id:'a2',kind:'assistant',text:'Blocked on tests.',createdAt:new Date().toISOString(),groupRequestId:'g1',agentName:'Robin',agentMemberId:'robin',groupStage:'blocked',parentTaskId:'t1'},{id:'other',kind:'assistant',text:'Do not show',createdAt:new Date().toISOString(),groupRequestId:'other'}] as MobileItem[];

// Spec: MUS-SPEC-23-1064A (docs/spec/clauses/23-mobile.md#mus-spec-23-1064a)
test('group thread shows scoped replies, stages, depth and agent profile actions',async()=>{
 await render(<GroupThread root={root} items={items}/>);
 await fireEvent.press(screen.getByLabelText('2 replies'));
 expect(screen.getByText('Group thread')).toBeTruthy();expect(screen.getByText('I will inspect it.')).toBeTruthy();expect(screen.getByText('Blocked')).toBeTruthy();expect(screen.getByText(/Nested task/)).toBeTruthy();expect(screen.queryByText('Do not show')).toBeNull();expect(screen.getByLabelText('Open Mira profile')).toBeTruthy();
});

test('working updates do not count as replies and completed assignments show who delegated',async()=>{
 const rows:MobileItem[]=[
   root,{...items[1]!,taskId:'t1'},
   {...items[2]!,id:'progress',taskId:'t2',kind:'notice',groupStage:'working',text:'Working on the check'},
   {...items[2]!,taskId:'t2'},
 ];
 await render(<GroupThread root={root} items={rows}/>);
 await fireEvent.press(screen.getByLabelText('2 replies'));
 expect(screen.queryByText('Working on the check')).toBeNull();
 expect(screen.getByText(/From Mira/)).toBeTruthy();
});

// Spec: MUS-SPEC-23-1156N (docs/spec/clauses/23-mobile.md#mus-spec-23-1156n)
test('a phone compares a draft with newer instructions before updating the team',async()=>{
 const prompt={...root,kind:'user' as const};
 const rows=[prompt,{...items[1]!,taskId:'m',text:'Earlier cost estimate'}];
 const target={name:'Mira',taskId:'m',revision:7,reviewable:true,status:'earlier',live:false,summary:false};
 let current={version:0,text:'',targets:[target,{...target,name:'Bea',taskId:'b',live:true,status:'live',reviewable:false},
   {...target,name:'Oli',taskId:'o',status:'uncertain',reviewable:false}]};
 const writes:any[]=[];
 const call=jest.fn(async(method:string,p:any)=>{
   expect(p.rootId).toBe('root');
   if(method==='chat.brief')return current;
   writes.push(p);
   if(writes.length===1)throw Error('offline');
   if(writes.length===2){current={...current,version:1,text:'Use EUR'};throw Error('conflict');}
   if(p.action==='revise')current={version:2,text:p.text,targets:current.targets.map(t=>t.live?{...t,status:'missed'}:t)};
   if(p.action==='retry')current={...current,targets:current.targets.map(t=>t.live?{...t,status:'sent'}:t)};
   if(p.action==='keep')current={...current,targets:current.targets.map(t=>t.taskId===p.taskId?{...t,status:'reviewed',reviewable:false}:t)};
   return current;
 });
 const connection={call} as unknown as import('../src/shared').MobileConnection;
 const thread=(canAct:boolean)=><GroupThread root={prompt} items={rows} connection={connection} canAct={canAct}/>;
 await render(thread(false));
 const press=async(label:string)=>fireEvent.press(await screen.findByLabelText(label));
 await press('1 reply');
 expect(await screen.findByText('Check delivery')).toBeTruthy();
 expect(screen.queryByText('Change brief')).toBeNull();
 await screen.rerender(thread(true));
 await press('Change brief');
 await fireEvent.changeText(screen.getByLabelText('Updated instructions'),'Exclude tax');
 await press('Update team');await press('Update team');
 expect(writes[0].changeId).toBeTruthy();expect(writes[1]).toEqual(writes[0]);
 expect(await screen.findByText('Use EUR')).toBeTruthy();
 expect(screen.getByDisplayValue('Exclude tax')).toBeTruthy();
 expect(screen.getByLabelText('Update team')).toBeDisabled();
 await press('Revise this version');await press('Update team');
 expect(writes[2]).toMatchObject({version:1,text:'Exclude tax'});
 expect(writes[2].changeId).not.toBe(writes[1].changeId);
 await screen.rerender(thread(false));
 expect(screen.queryByText('Retry missed updates')).toBeNull();
 await press('Review Mira’s result');
 expect(screen.getAllByText('Earlier cost estimate').length).toBeGreaterThan(1);
 expect(screen.queryByText('Keep earlier result')).toBeNull();
 await screen.rerender(thread(true));
 await press('Retry missed updates');
 expect(writes[3]).toEqual({rootId:'root',action:'retry',version:2});
 expect(await screen.findByText('Sent')).toBeTruthy();
 expect(screen.queryByText('Retry missed updates')).toBeNull();
 await press('Keep earlier result');
 expect(writes[4]).toEqual({rootId:'root',action:'keep',version:2,taskId:'m',taskRevision:7});
 expect(await screen.findByText('Reviewed')).toBeTruthy();
});

// Spec: MUS-SPEC-23-1156O (docs/spec/clauses/23-mobile.md#mus-spec-23-1156o)
test('a phone edits answer checks before the first reply',async()=>{
 const prompt={...root,kind:'user' as const};
 const queued={name:'Mira',taskId:'m',revision:7,reviewable:false,status:'next',live:false,summary:false};
 const call=jest.fn(async(method:string,p:any)=>method==='chat.brief'
   ?{version:1,text:'Check cost',checks:{include:['tax'],exclude:[]},targets:[queued]}
   :{version:2,text:p.text,checks:p.checks,targets:[{...queued,status:'included',verification:'mismatch',verificationNote:'Found VAT'}]});
 const connection={call} as unknown as import('../src/shared').MobileConnection;
 await render(<GroupThread root={prompt} items={[prompt]} connection={connection} canAct/>);
 await fireEvent.press(screen.getByLabelText('Working…'));
 await fireEvent.press(await screen.findByLabelText('Edit instructions'));
 await fireEvent.changeText(screen.getByDisplayValue('tax'),'');
 const exclude=screen.getByLabelText('Must exclude');
 await fireEvent.changeText(exclude,'1\n2\n3\n4\n5\n6\n7');
 expect(screen.getByLabelText('Update team')).toBeDisabled();
 await fireEvent.changeText(exclude,' VAT ');
 await fireEvent.press(screen.getByLabelText('Update team'));
 expect(call).toHaveBeenLastCalledWith('chat.updateBrief',expect.objectContaining({rootId:'root',version:1,text:'Check cost',checks:{include:[],exclude:['VAT']}}));
 expect(await screen.findByText('Found VAT')).toBeTruthy();
 expect(screen.getByText('Included at start')).toBeTruthy();
});

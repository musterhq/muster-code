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

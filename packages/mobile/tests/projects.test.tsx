import {ChatsHome} from '../src/screens/ChatsHome';
import {act, fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import {ChatsScreen} from '../src/screens/ChatsScreen';
import {fakeConnection, layOutRows, layOutTimeline} from './fake-connection';

// Spec: MUS-SPEC-23-933A (docs/spec/clauses/23-mobile.md#mus-spec-23-933a)
test('Projects opens the right computer and ignores folders with the same name', async () => {
  const chat = {id:'chat', place:'Launch', updatedAt:new Date().toISOString(), status:'completed' as const, needsYou:0};
  const sources = ['Studio','Laptop'].map(name => ({id:name, name, connection:fakeConnection({'chats.list':{chats:[
    {...chat, title:name+' build', projectId:'project'}, {...chat, id:'folder', title:'Folder chat'},
  ]}}, 'read-only')}));
  const open = jest.fn();
  await render(<ChatsScreen projects sources={sources} onOpen={open}/>);
  await layOutTimeline('chats-list');
  await screen.findByText('Laptop build');
  await layOutRows('chats-list');
  expect(screen.queryAllByText('Folder chat')).toHaveLength(0);
  expect(screen.getByRole('header',{name:'Launch · Studio'})).toBeTruthy();
  await fireEvent.press(screen.getByText('Laptop build'));
  expect(open).toHaveBeenCalledWith('chat','Laptop');
  await act(async()=>sources[1]!.connection.emit({type:'chats',chats:[]}));
  expect(screen.queryByText('Laptop build')).toBeNull();
  expect(screen.getByText('Studio build')).toBeTruthy();
  expect(sources.flatMap(s=>s.connection.calls.map(c=>c.method))).toEqual(['chats.list','chats.list']);
});

// Spec: MUS-SPEC-23-951B (docs/spec/clauses/23-mobile.md#mus-spec-23-951b)
test('Projects expands tasks on the selected computer and opens the run without dispatch', async () => {
  const source = fakeConnection({
    'chats.list': {chats:[]},
    'projects.list': {projects:[{id:'p', name:'Dispatch'}]},
    'projects.tasks': {tasks:[{id:'t', title:'Count orders', state:'implemented', owner:'Rhea', blockedBy:0,
      run:{status:'completed',chatId:'run-chat',trigger:'user',startedAt:new Date().toISOString()}}], truncated:false, checkedAt:new Date().toISOString()},
  }, 'read-only');
  const open=jest.fn();
  await render(<ChatsHome projects computers={[{id:'studio',name:'Studio',connection:source,path:'relay',access:'read-only'}]}
    selectedId="studio" showAll={false} onSelect={jest.fn()} onShowAll={jest.fn()} onPair={jest.fn()} onOpen={open}/>);
  await fireEvent.press(await screen.findByText('Tasks'));
  await fireEvent.press(await screen.findByText('Dispatch'));
  await screen.findByText('Count orders');
  expect(screen.getByText(/Rhea/)).toBeTruthy();
  expect(screen.getByText(/Implemented/)).toBeTruthy();
  await fireEvent.press(screen.getByRole('button',{name:/Open run for Count orders/}));
  expect(open).toHaveBeenCalledWith('run-chat','studio');
  await fireEvent.press(screen.getByText('Conversations'));
  expect(source.calls.filter(call=>call.method==='projects.list')).toHaveLength(1);
  expect(source.calls.every(call=>['chats.list','projects.list','projects.tasks'].includes(call.method))).toBe(true);
});

// Spec: MUS-SPEC-23-989A (docs/spec/clauses/23-mobile.md#mus-spec-23-989a)
test('project decisions use only the selected computer and current run and refresh after approval', async()=>{
  const need={chatId:'run',itemId:'request',chatTitle:'Count orders',kind:'approval' as const,summary:'Check the totals',createdAt:new Date().toISOString(),approval:{kind:'command' as const,command:'node orders.mjs'}};
  let reviewed=false;
  const source=fakeConnection({
    'chats.list':{chats:[]},'projects.list':{projects:[{id:'p',name:'Dispatch'}]},
    'projects.tasks':()=>({tasks:[{id:'t',title:'Count orders',owner:'Rhea',state:reviewed?'implemented':'needs-input',blockedBy:0,
      run:{status:reviewed?'completed':'running',chatId:'run',trigger:'user',startedAt:new Date().toISOString()}}],truncated:false,checkedAt:new Date().toISOString()}),
    'needs.list':()=>({needs:reviewed?[]:[need,{...need,itemId:'other',chatId:'other',approval:{kind:'command',command:'other workspace'}}]}),
    'approval.respond':()=>{reviewed=true;return {};},
  },'read-only');
  await render(<ChatsHome projects computers={[{id:'studio',name:'Studio',connection:source,path:'relay',access:'read-only'}]}
    selectedId="studio" showAll={false} onSelect={jest.fn()} onShowAll={jest.fn()} onPair={jest.fn()} onOpen={jest.fn()}/>);
  await fireEvent.press(await screen.findByText('Tasks'));
  await fireEvent.press(await screen.findByText('Dispatch'));
  expect(await screen.findByText('node orders.mjs')).toBeTruthy();
  expect(screen.queryByText('other workspace')).toBeNull();
  expect(screen.queryByText('Approve')).toBeNull();
  await act(async()=>source.emit({type:'access',access:'act'}));
  await fireEvent.press(await screen.findByText('Approve'));
  expect(source.calls.filter(c=>c.method==='approval.respond')).toEqual([{method:'approval.respond',params:{itemId:'request',decision:'accept'}}]);
  await act(async()=>source.emit({type:'needs',needs:[]}));
  expect(await screen.findByText(/Implemented/)).toBeTruthy();
  expect(screen.queryByText('Approve')).toBeNull();
});

// Spec: MUS-SPEC-23-1067C (docs/spec/clauses/23-mobile.md#mus-spec-23-1067c)
test('the ticket board keeps implemented work in review and opens evidence for the selected run',async()=>{
 const source=fakeConnection({
  'chats.list':{chats:[]},'projects.list':{projects:[{id:'proj',name:'Checkout'}]},
  'projects.tasks':{checkedAt:new Date().toISOString(),truncated:false,tasks:[
   {id:'a',key:'PAY-1',title:'Retry safely',owner:'Jo',avatar:'frog',state:'implemented',blockedBy:0,run:{chatId:'c1',status:'completed',trigger:'user',startedAt:new Date().toISOString()}},
   {id:'b',key:'PAY-2',title:'Review copy',owner:'Lee',state:'verified',blockedBy:0,run:null}]},
  'projects.evidence':{key:'PAY-1',runs:[{runId:'r1',chatId:'c1',tests:2,endedAt:new Date().toISOString(),files:[{path:'src/retry.ts',status:'modified',adds:7,dels:3}]}]},
  'projects.diff':{path:'src/retry.ts',runId:'r1',status:'modified',adds:7,dels:3,afterHash:'',palette:[],lines:[],hunks:[],from:0,total:0,next:null}
 },'read-only');
 await render(<ChatsHome projects computers={[{id:'studio',name:'Studio',connection:source,path:'relay',access:'read-only'}]} selectedId="studio" showAll={false} onSelect={jest.fn()} onShowAll={jest.fn()} onPair={jest.fn()} onOpen={jest.fn()}/>);
 await fireEvent.press(await screen.findByText('Tasks'));
 await fireEvent.press(await screen.findByText('Checkout'));
 await fireEvent.press(await screen.findByLabelText('In review, 1 ticket'));
 expect(screen.queryByText('Review copy')).toBeNull();
 await fireEvent.press(screen.getByLabelText('Open ticket PAY-1'));
 await fireEvent.press(await screen.findByText('src/retry.ts'));
 await waitFor(()=>expect(source.calls).toContainEqual({method:'projects.diff',params:{projectId:'proj',taskId:'a',chatId:'c1',runId:'r1',path:'src/retry.ts',from:0}}));
 expect(screen.queryByRole('button',{name:'Keep'})).toBeNull();
});

import {TicketReview} from '../src/components/TicketReview';
import {Alert} from 'react-native';

// Spec: MUS-SPEC-23-1070B (docs/spec/clauses/23-mobile.md#mus-spec-23-1070b)
test('ticket decisions track access, require a note for changes and confirm the current review',async()=>{
 const source=fakeConnection({'projects.evidence':{runs:[],review:{token:'abc',stage:2,stages:2,kind:'approval'}}},'read-only');
 const close=jest.fn(),updated=jest.fn();
 const confirm=jest.spyOn(Alert,'alert').mockImplementation(()=>{});
 try {
  await render(<TicketReview connection={source} projectId="p" task={{id:'t',key:'PAY-9',title:'Check retries',state:'review',owner:'Jo',blockedBy:0,run:null}} close={close} onOpen={jest.fn()} onDecided={updated}/>);
  await screen.findByText(/Stage 2 of 2/);
  expect(screen.queryByLabelText('Approve review')).toBeNull();
  await act(async()=>source.emit({type:'access',access:'act'}));
  expect(await screen.findByLabelText('Request changes')).toBeDisabled();
  await fireEvent.press(screen.getByLabelText('Approve review'));
  const decisions=()=>source.calls.filter(c=>c.method==='projects.decide');
  expect(decisions()).toHaveLength(0);
  await act(async()=>confirm.mock.calls[0]![2]![1]!.onPress?.());
  expect(decisions()).toEqual([{method:'projects.decide',params:{projectId:'p',taskId:'t',token:'abc',decision:'approve',note:''}}]);
  expect(updated).toHaveBeenCalledTimes(1);
  expect(close).toHaveBeenCalledTimes(1);
 } finally {confirm.mockRestore();}
});

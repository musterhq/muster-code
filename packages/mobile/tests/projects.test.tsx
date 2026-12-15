import {ChatsHome} from '../src/screens/ChatsHome';
import {act, fireEvent, render, screen} from '@testing-library/react-native';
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

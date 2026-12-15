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

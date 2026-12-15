import {fireEvent,render,screen} from '@testing-library/react-native';
import {ProjectInbox} from '../src/screens/ProjectInbox';
import {fakeConnection} from './fake-connection';

test('project inbox groups real project chats and exposes project, chat and task actions',async()=>{
 const connection=fakeConnection({'projects.list':{projects:[{id:'p1',name:'Dispatch'}]},'chats.list':{chats:[{id:'c1',title:'Review orders',projectId:'p1',status:'completed',updatedAt:new Date().toISOString(),place:'Dispatch',needsYou:0},{id:'c2',title:'Older',projectId:'p1',status:'idle',updatedAt:'2020-01-01T00:00:00.000Z',place:'Dispatch',needsYou:0}]}});
 const opened:string[]=[];await render(<ProjectInbox sources={[{id:'computer',name:'Mac',connection}]} onOpen={(chat,computer)=>opened.push(`${chat}:${computer}`)} onCreate={jest.fn()} onTasks={(project,computer)=>opened.push(`tasks:${project}:${computer}`)}/>);
 await screen.findByText('Dispatch');expect(screen.getByText(/Review orders/)).toBeTruthy();
 await fireEvent.press(screen.getByLabelText('Dispatch project'));expect(opened).toEqual(['c1:computer']);
 await fireEvent.press(screen.getByLabelText('All chats in Dispatch'));await fireEvent.press(screen.getByLabelText('Older'));expect(opened.at(-1)).toBe('c2:computer');
 await fireEvent.press(screen.getByLabelText('Tasks for Dispatch'));expect(opened.at(-1)).toBe('tasks:p1:computer');
});

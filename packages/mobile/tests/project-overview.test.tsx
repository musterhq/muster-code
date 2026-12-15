import {fireEvent,render,screen} from '@testing-library/react-native';
import {ProjectOverview} from '../src/screens/ProjectOverview';
import {fakeConnection} from './fake-connection';

// Spec: MUS-SPEC-23-1053B (docs/spec/clauses/23-mobile.md#mus-spec-23-1053b)
test('project overview renders real sections and keeps task, chat and new actions reachable',async()=>{
 const open=jest.fn(),tasks=jest.fn(),fresh=jest.fn(),back=jest.fn();const connection=fakeConnection({'projects.overview':{id:'p',name:'Dispatch operations',goal:'Ship the release',sections:{roster:[{id:'r',title:'Mira',detail:'Reviewer'}],context:[{id:'c',title:'Orders',detail:'Count orders',chatId:'chat'}],memory:[],ledger:null,schedules:[],automations:[]}},'chats.list':{chats:[{id:'chat',title:'Dispatch chat',status:'idle',updatedAt:new Date().toISOString(),place:'Dispatch',needsYou:0,projectId:'p'}]}});
 await render(<ProjectOverview connection={connection} projectId="p" onOpen={open} onTasks={tasks} onNew={fresh} onBack={back}/>);
 expect(await screen.findByText('Dispatch operations')).toBeTruthy();expect(screen.getByText('Roster')).toBeTruthy();expect(screen.getByText('Context')).toBeTruthy();
 await fireEvent.press(screen.getByRole('button',{name:'Tasks'}));expect(tasks).toHaveBeenCalled();await fireEvent.press(screen.getByRole('button',{name:'Open Dispatch chat'}));expect(open).toHaveBeenCalledWith('chat');await fireEvent.press(screen.getByRole('button',{name:'New chat'}));expect(fresh).toHaveBeenCalled();
});

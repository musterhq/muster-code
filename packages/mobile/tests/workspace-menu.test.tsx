import {fireEvent,render,screen} from '@testing-library/react-native';
import {WorkspaceMenu,MenuButton,AssistantShortcut} from '../src/components/WorkspaceMenu';
jest.mock('../src/hostedClient',()=>({
 sessionOrigin:async()=>'https://studio.example.org',teamPolicy:async()=>({personalAgents:true,showModelControls:false,canManage:false}),
 listAssistants:async()=>[{id:'m1',title:'Mira',assistant:true}],
}));
// Spec: MUS-SPEC-23-1041A (docs/spec/clauses/23-mobile.md#mus-spec-23-1041a)
test('the Chats sidebar opens the signed-in assistant and keeps navigation separate from projects',async()=>{
 const navigate=jest.fn();
 await render(<WorkspaceMenu path="/" navigate={navigate} needs={3} selected={null}><MenuButton/><AssistantShortcut/></WorkspaceMenu>);
 await fireEvent.press(await screen.findByLabelText('Open Mira'));
 expect(navigate).toHaveBeenCalledWith('hosted','m1');
 await fireEvent.press(screen.getByLabelText('Open sidebar'));
 expect(await screen.findByText('Projects')).toBeTruthy();
 expect(screen.getByText('Needs you')).toBeTruthy();
 expect(screen.getByText('3')).toBeTruthy();
 await fireEvent.press(screen.getByLabelText('Mira'));
 expect(navigate).toHaveBeenLastCalledWith('hosted','m1');
 expect(screen.queryByTestId('workspace-drawer')).toBeNull();
});

import {fakeConnection} from './fake-connection';
// Spec: MUS-SPEC-23-1052C (docs/spec/clauses/23-mobile.md#mus-spec-23-1052c)
test('sidebar separates folders, projects and ordinary chats even when names match',async()=>{
 const row={place:'Muster',updatedAt:new Date().toISOString(),status:'idle',needsYou:0};
 const connection=fakeConnection({'chats.list':{chats:[
   {...row,id:'a',title:'Team room',projectId:'p',folderId:'f'},
   {...row,id:'b',title:'Source files',folderId:'f'},
   {...row,id:'c',place:null,title:'Personal notes'}]},
   'folders.list':{folders:[{id:'f',name:'Muster'}]},'projects.list':{projects:[{id:'p',name:'Muster'}]}});
 const navigate=jest.fn();
 await render(<WorkspaceMenu selected={{id:'pc',connection,name:'Studio',access:'act',path:'lan'}} needs={0} path="/" navigate={navigate}><MenuButton/></WorkspaceMenu>);
 await fireEvent.press(screen.getByLabelText('Open sidebar'));
 expect(await screen.findByText('Personal notes')).toBeTruthy();
 expect(screen.queryByRole('button',{name:'Chats'})).toBeNull();
 expect(screen.getByRole('header',{name:'Chats'})).toBeTruthy();
 expect(screen.queryByText('Team room')).toBeNull();
 expect(screen.queryByText('Source files')).toBeNull();
 expect(screen.getAllByRole('header').map(h=>h.props.children)).toEqual(['Folders','Projects','Chats']);
 await fireEvent.press(screen.getByLabelText('Folder Muster'));
 expect(await screen.findByText('Source files')).toBeTruthy();
 expect(screen.queryByText('Team room')).toBeNull();
 await fireEvent.press(screen.getByLabelText('Project Muster'));
 expect(navigate).toHaveBeenCalledWith('project','p');
});

// Spec: MUS-SPEC-23-1056B (docs/spec/clauses/23-mobile.md#mus-spec-23-1056b)
test('a wide window keeps a compact sidebar next to the conversation and folds back to a drawer',async()=>{
 const go=jest.fn();
 const tree=(width:number)=><WorkspaceMenu path="/" selected={null} needs={0} navigate={go} width={width}><MenuButton/></WorkspaceMenu>;
 const ui=await render(tree(840));
 expect(screen.getByTestId('workspace-sidebar').props.style).toEqual(expect.arrayContaining([expect.objectContaining({width:294})]));
 expect(screen.getByTestId('workspace-detail')).toBeTruthy();
 await fireEvent.press(screen.getByLabelText('Hide sidebar'));
 expect(screen.queryByTestId('workspace-sidebar')).toBeNull();
 await fireEvent.press(screen.getByLabelText('Open sidebar'));
 await ui.rerender(tree(390));
 expect(screen.queryByTestId('workspace-sidebar')).toBeNull();
 await fireEvent.press(screen.getByLabelText('Open sidebar'));
 expect(screen.getByTestId('workspace-drawer')).toBeTruthy();
});

// Spec: MUS-SPEC-23-1057A (docs/spec/clauses/23-mobile.md#mus-spec-23-1057a)
test('phone navigation leaves the composer full width and keeps the sidebar controls reachable',async()=>{
 await render(<WorkspaceMenu width={360} path="/chat/abc" selected={{id:"pc",name:"Studio",access:"act",path:"lan",connection:null}} needs={0} navigate={jest.fn()}><MenuButton/></WorkspaceMenu>);
 await fireEvent.press(screen.getByLabelText('Open sidebar'));
 expect(screen.queryByTestId('workspace-sidebar')).toBeNull();
 expect(screen.getByTestId('workspace-drawer')).toBeTruthy();
 expect(screen.getByLabelText('Settings')).toBeTruthy();
 expect(screen.getByLabelText('New chat')).toBeTruthy();
 await fireEvent.press(screen.getByLabelText('Close sidebar'));
 expect(screen.getByTestId('workspace-detail')).toBeTruthy();
});

// Spec: MUS-SPEC-23-1057B (docs/spec/clauses/23-mobile.md#mus-spec-23-1057b)
test('the fixed New chat button leaves a folder without inheriting its scope',async()=>{
 const navigate=jest.fn();
 const connection=fakeConnection({'folders.list':{folders:[{id:'f',name:'Code'}]},'projects.list':{projects:[]},'chats.list':{chats:[]}});
 await render(<WorkspaceMenu width={360} path="/chat/a" selected={{id:'pc',connection,name:'Studio',access:'act',path:'lan'}} needs={0} navigate={navigate}><MenuButton/></WorkspaceMenu>);
 await fireEvent.press(screen.getByLabelText('Open sidebar'));
 await fireEvent.press(await screen.findByLabelText('Folder Code'));
 await fireEvent.press(screen.getByTestId('independent-new-chat'));
 expect(navigate).toHaveBeenCalledWith('new-chat',undefined);
 expect(screen.queryByTestId('workspace-sidebar')).toBeNull();
});

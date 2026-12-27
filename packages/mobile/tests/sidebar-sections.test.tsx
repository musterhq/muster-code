import {useSidebarSections} from '../src/sidebarSections';
import {act,fireEvent,render,renderHook,screen} from '@testing-library/react-native';
import {StyleSheet} from 'react-native';
import {WorkspaceMenu,MenuButton} from '../src/components/WorkspaceMenu';
import {fakeConnection} from './fake-connection';

const mem=new Map<string,string>();
jest.mock('expo-secure-store',()=>({getItemAsync:async(k:string)=>(global as any).__mem.get(k)??null,setItemAsync:async(k:string,v:string)=>{(global as any).__mem.set(k,v);},deleteItemAsync:async(k:string)=>{(global as any).__mem.delete(k);}}));
jest.mock('../src/hostedClient',()=>({sessionOrigin:async()=>null,listAssistants:async()=>[]}));
beforeEach(()=>{(global as any).__mem=mem;mem.clear();});

const row={place:'Muster',updatedAt:new Date().toISOString(),status:'idle',needsYou:0};
const answers=(extra:object[]=[])=>({'chats.list':{chats:[
 {...row,id:'b',title:'Source files',folderId:'f'},{...row,id:'c',place:null,title:'Personal notes'},...extra]},
 'folders.list':{folders:[{id:'f',name:'Muster'}]},'projects.list':{projects:[{id:'p',name:'Atlas'}]}});
const pc=(id:string,extra?:object[])=>({id,connection:fakeConnection(answers(extra)),name:id,access:'act' as const,path:'lan' as const});
const flush=()=>act(async()=>{await new Promise(r=>setTimeout(r,0));});
const open=async(selected:any,width?:number)=>{
 const ui=await render(<WorkspaceMenu selected={selected} needs={0} path="/" navigate={jest.fn()} width={width}><MenuButton/></WorkspaceMenu>);
 if(!width||width<600)await fireEvent.press(screen.getByLabelText('Open sidebar'));
 await screen.findByLabelText('Show or hide sections');
 await flush();
 return ui;
};
const headers=()=>screen.queryAllByRole('header').map(h=>h.props.children);

// Spec: MUS-SPEC-23-1085A (docs/spec/clauses/23-mobile.md#mus-spec-23-1085a)
test('sidebar sections hide and show independently, persist per computer and never hide the way back',async()=>{
 const hook=await renderHook(()=>useSidebarSections('rapid'));
 await act(async()=>{
  hook.result.current.set('folders',false);
  hook.result.current.set('projects',false);
 });
 await flush();
 expect(hook.result.current.visible).toMatchObject({folders:false,projects:false});
 expect(JSON.parse(mem.get('muster.sidebar.v1.rapid')!)).toMatchObject({folders:false,projects:false});
 await hook.unmount();
 const a=pc('a'),b=pc('b');
 const ui=await open(a);
 expect(await screen.findByText('Personal notes')).toBeTruthy();
 expect(headers()).toEqual(['Folders','Projects','Chats']);
 await fireEvent.press(screen.getByLabelText('Show or hide sections'));
 const sw=(n:string)=>screen.getByRole('switch',{name:n});
 expect(sw('Folders').props.accessibilityState.checked).toBe(true);
 await fireEvent.press(sw('Folders'));
 expect(headers()).toEqual(['Projects','Chats']);
 expect(screen.queryByText('No folders on this computer')).toBeNull();
 await fireEvent.press(sw('Chats'));
 expect(headers()).toEqual(['Projects']);
 expect(screen.queryByText('Personal notes')).toBeNull();
 expect(screen.queryByText('No chats yet')).toBeNull();
 // Hide all keeps the way back: search, New chat, Settings, the eye itself.
 await fireEvent.press(screen.getByRole('button',{name:'Hide all'}));
 expect(headers()).toEqual([]);
 expect(screen.queryByText('Atlas')).toBeNull();
 for(const n of ['Find a conversation','New chat','Settings','Inbox','Show or hide sections'])expect(screen.getByLabelText(n)).toBeTruthy();
 // Search still finds hidden data.
 await fireEvent.press(screen.getByLabelText('Find a conversation'));
 await fireEvent.changeText(screen.getByLabelText('Search chats'),'Personal');
 expect(await screen.findByText('Personal notes')).toBeTruthy();
 await fireEvent.changeText(screen.getByLabelText('Search chats'),'');
 await fireEvent.press(screen.getByLabelText('Find a conversation'));
 // Persisted for this computer only; a restart restores it, another computer stays default.
 await flush();
 await ui.unmount();
 await open(a);
 expect(headers()).toEqual([]);
 await fireEvent.press(screen.getByLabelText('Show or hide sections'));
 await fireEvent.press(screen.getByRole('button',{name:'Show all'}));
 expect(headers()).toEqual(['Folders','Projects','Chats']);
 await flush();
});

test('sections are remembered per computer and bad saved data falls back to everything visible',async()=>{
 mem.set('muster.sidebar.v1.a',JSON.stringify({folders:false,projects:true,chats:true,pinned:true}));
 mem.set('muster.sidebar.v1.junk','{not json');
 mem.set('muster.sidebar.v1.odd',JSON.stringify({folders:'no',chats:7}));
 const u1=await open(pc('a'));await flush();
 expect(headers()).toEqual(['Projects','Chats']);
 await u1.unmount();
 for(const id of ['b','junk','odd']){const u=await open(pc(id));await flush();expect(headers()).toEqual(['Folders','Projects','Chats']);await u.unmount();}
});

// Spec: MUS-SPEC-23-1085B (docs/spec/clauses/23-mobile.md#mus-spec-23-1085b)
test('pinned never appears without real data and the eye control stays accessible at narrow and tablet widths',async()=>{
 for(const width of [320,1024]){
  const none=await open(pc('a'),width);
  expect(headers()).not.toContain('Pinned');
  const eye=screen.getByLabelText('Show or hide sections');
  expect(StyleSheet.flatten(eye.props.style).width).toBeGreaterThanOrEqual(44);
  await fireEvent.press(eye);
  const pinned=screen.getByRole('switch',{name:'Pinned'});
  expect(pinned.props.accessibilityState.disabled).toBe(true);
  expect(screen.getByText(/Pinned chats are not shared by this computer/)).toBeTruthy();
  await none.unmount();
  const withData=await open(pc('a',[{...row,id:'z',place:null,title:'Pinned checklist',pinned:true}]),width);
  expect(headers()).toContain('Pinned');
  expect(screen.getAllByText('Pinned checklist').length).toBe(1);
  await fireEvent.press(screen.getByLabelText('Show or hide sections'));
  await fireEvent.press(screen.getByRole('switch',{name:'Pinned'}));
  expect(headers()).not.toContain('Pinned');
  await withData.unmount();mem.clear();
 }
});

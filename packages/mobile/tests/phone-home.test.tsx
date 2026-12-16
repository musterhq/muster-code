import {render,screen,fireEvent} from '@testing-library/react-native';
import {PhoneHome} from '../src/screens/PhoneHome';
import {fakeConnection,layOutTimeline} from './fake-connection';
jest.mock('expo-secure-store',()=>({getItemAsync:async()=> 'saved',setItemAsync:jest.fn()}));

// Spec: MUS-SPEC-23-1047A (docs/spec/clauses/23-mobile.md#mus-spec-23-1047a)
test('phone home returns to the last available thread without rendering another chats list',async()=>{
 const row={id:'saved',title:'My conversation',place:'Muster',needsYou:0,status:'idle',updatedAt:new Date().toISOString()};
 const connection=fakeConnection({'chats.list':{chats:[{...row,id:'recent'},row]},'chat.open':{chat:row,items:[],revision:1,seq:0}});
 const open=jest.fn();
 await render(<PhoneHome view={{id:'host',name:'Muster',path:'lan',access:'act',connection}} onOpen={open} onOptions={()=>{}}/>);
 await screen.findByText('My conversation');
 await layOutTimeline();
 expect(screen.queryByTestId('chats-list')).toBeNull();
 expect(screen.getByTestId('composer-input')).toBeTruthy();
 await fireEvent.press(screen.getByLabelText('Files'));
 expect(open).toHaveBeenCalledWith('/files','saved');
});

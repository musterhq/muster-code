import {chatEdge} from '../src/components/ChatEdges';

// Spec: MUS-SPEC-23-1057E (docs/spec/clauses/23-mobile.md#mus-spec-23-1057e)
test('inward swipes open the corresponding chat pane and leave scroll and mid-screen gestures alone',()=>{
 expect(chatEdge(360,24,72,5)).toBe('navigation');
 expect(chatEdge(360,330,-65,2)).toBe('tools');
 expect(chatEdge(360,180,-90,5)).toBeNull();
 expect(chatEdge(360,16,45,96)).toBeNull();
 expect(chatEdge(360,338,-5,0)).toBeNull();
});

import {fireEvent,render,screen} from '@testing-library/react-native';
import {Dimensions,Text} from 'react-native';
import {ChatEdges} from '../src/components/ChatEdges';
import {WorkspaceMenu} from '../src/components/WorkspaceMenu';
jest.mock('../src/hostedClient',()=>({sessionOrigin:async()=>null}));
test('a right edge swipe opens chat tools and passes the chosen destination to the active thread',async()=>{
 const open=jest.fn();
 await render(<WorkspaceMenu selected={null} needs={0} path="/chat/thread" navigate={jest.fn()}><ChatEdges onOpen={open}><Text>Keep this draft</Text></ChatEdges></WorkspaceMenu>);
 const chat=screen.getByTestId('chat-edges'),width=Dimensions.get('window').width;
 const touch=(x:number,y:number)=>({nativeEvent:{pageX:x,pageY:y,touches:[{}]}});
 await fireEvent(chat,'touchStart',touch(width-20,150));
 await fireEvent(chat,'touchMove',touch(width-25,224));
 await fireEvent(chat,'touchEnd',touch(width-100,150));
 expect(screen.queryByText('Workspace')).toBeNull();
 await fireEvent(chat,'touchStart',touch(width-20,150));
 await fireEvent(chat,'touchEnd',touch(width-100,150));
 await fireEvent.press(screen.getByLabelText('Files'));
 expect(open).toHaveBeenCalledWith('/files');
 expect(screen.getByText('Keep this draft')).toBeTruthy();
 await fireEvent(chat,'touchStart',touch(18,150));
 await fireEvent(chat,'touchEnd',touch(140,150));
 expect(screen.getByText('Folders')).toBeTruthy();
});

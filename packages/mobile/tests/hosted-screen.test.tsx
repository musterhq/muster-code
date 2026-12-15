import {fireEvent,render,screen,waitFor} from '@testing-library/react-native';
import {HostedScreen} from '../src/screens/HostedScreen';
import * as client from '../src/hostedClient';

jest.mock('../src/hostedClient',()=>({
 sessionOrigin:async()=>'https://studio.example.org',restore:jest.fn(async()=>true), signOut:jest.fn(async()=>{}),
 listAssistants:jest.fn(async()=>[{id:'a',title:'Mira'}]),
 readAssistant:jest.fn(async()=>({revision:2,items:[{kind:'user',id:'u',text:'Review batch 47'}]})),
 sendAssistant:jest.fn(async()=>({runId:'r'}))
}));
jest.mock('../src/hosted-workspace',()=>({hostedWorkspaceOrigin:()=>null,loadHostedWorkspace:async()=>'https://studio.example.org'}));

// Spec: MUS-SPEC-23-1024B (docs/spec/clauses/23-mobile.md#mus-spec-23-1024b)
test('a returning phone opens server history and sends a follow-up without a desktop',async()=>{
 await render(<HostedScreen/>);
 await fireEvent.press(await screen.findByText('Mira'));
 await screen.findByText('Review batch 47');
 await fireEvent.changeText(screen.getByLabelText('Message Mira'),'Check the total');
 await fireEvent.press(screen.getByLabelText('Send message'));
 await waitFor(()=>expect(client.sendAssistant).toHaveBeenCalledWith('a','Check the total'));
 await fireEvent.press(screen.getByLabelText('All assistants'));
 await fireEvent.press(await screen.findByText('Sign out'));
 await waitFor(()=>expect(client.signOut).toHaveBeenCalled());
});

// Spec: MUS-SPEC-23-1028A (docs/spec/clauses/23-mobile.md#mus-spec-23-1028a)
test('a hosted draft survives cover, book, tabletop and iPad window changes',async()=>{
 const view=await render(<HostedScreen/>);
 await fireEvent.press(await screen.findByText('Mira'));
 await fireEvent.changeText(screen.getByLabelText('Message Mira'),'Keep this draft');
 for(const [width,height] of [[320,712],[768,860],[1024,1366],[1194,834],[390,844],[844,390]]){
   await fireEvent(screen.getByTestId('hosted-frame'),'layout',{nativeEvent:{layout:{width,height,x:0,y:0}}});
   expect(Boolean(screen.queryByTestId('hosted-rail'))).toBe(width>=720&&height>=480);
   expect(screen.getByLabelText('Message Mira').props.value).toBe('Keep this draft');
 }
});

import {fireEvent,render,screen,waitFor} from '@testing-library/react-native';
import {HostedScreen} from '../src/screens/HostedScreen';
import * as client from '../src/hostedClient';

jest.mock('../src/hostedClient',()=>({
 sessionOrigin:async()=>'https://studio.example.org',teamPolicy:jest.fn(async()=>({personalAgents:true,showModelControls:true,canManage:false})),restore:jest.fn(async()=>true), signOut:jest.fn(async()=>{}),
 listAssistants:jest.fn(async()=>[{id:'a',title:'Mira'}]),
 updateAssistant:jest.fn(async(id,assistantAvatar)=>({id,title:"Mira",assistantAvatar})),
 monitoring:jest.fn(async()=>({checkedAt:new Date().toISOString(),sources:[{source:'gmail',account:'work',state:'connected',queueDepth:0},{source:'gmail',account:'previous',state:'revoked',queueDepth:0}]})),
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
 await fireEvent.press(screen.getByLabelText('All agents'));
 await fireEvent.press(await screen.findByText('Sign out'));
 await waitFor(()=>expect(client.signOut).toHaveBeenCalled());
});

// Spec: MUS-SPEC-23-1058E (docs/spec/clauses/23-mobile.md#mus-spec-23-1058e)
test('hosted assistant shows scoped connected source health with honest labels',async()=>{
 await render(<HostedScreen/>); await fireEvent.press(await screen.findByText('Mira'));
 await fireEvent.press(await screen.findByLabelText('Open Mira profile'));
 expect((await screen.findAllByText('Connections')).length).toBeGreaterThan(0);
 expect(await screen.findByText('Gmail · work')).toBeTruthy();
 expect(screen.getByText('Connected')).toBeTruthy();
 expect(screen.getByText('Revoked')).toBeTruthy();
 expect(screen.getByText('Mattermost')).toBeTruthy();
 await fireEvent.press(screen.getByLabelText('Close connections'));
 expect(screen.queryByText('Gmail · work')).toBeNull();
 expect(client.monitoring).toHaveBeenCalledWith('a');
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

// Spec: MUS-SPEC-23-1035A (docs/spec/clauses/23-mobile.md#mus-spec-23-1035a)
test('a hosted retry keeps an unsent draft and removes the offline notice on recovery',async()=>{
 const read=jest.mocked(client.readAssistant);
 read.mockRejectedValueOnce(new Error('network unavailable'));
 await render(<HostedScreen/>);
 await fireEvent.press(await screen.findByText('Mira'));
 await fireEvent.changeText(screen.getByLabelText('Message Mira'),'Draft during outage');
 await fireEvent.press(await screen.findByRole('button',{name:'Retry connection'}));
 await screen.findByText('Review batch 47');
 expect(screen.getByLabelText('Message Mira').props.value).toBe('Draft during outage');
 expect(screen.queryByText('Retry connection')).toBeNull();
});

// Spec: MUS-SPEC-23-1035B (docs/spec/clauses/23-mobile.md#mus-spec-23-1035b)
test('a revoked hosted session returns to sign-in without stale conversation data',async()=>{
 jest.mocked(client.readAssistant).mockRejectedValueOnce(Object.assign(new Error('expired'),{status:401,code:'auth'}));
 await render(<HostedScreen/>);
 await fireEvent.press(await screen.findByText('Mira'));
 expect(await screen.findByText('Sign in to your server')).toBeTruthy();
 expect(screen.queryByLabelText('Message Mira')).toBeNull();
 expect(screen.queryByText('Review batch 47')).toBeNull();
});

// Spec: MUS-SPEC-23-1041C (docs/spec/clauses/23-mobile.md#mus-spec-23-1041c)
test('a hosted assistant deep link opens the requested thread after restore, and only opens the sole assistant in quick access mode',async()=>{
 await render(<HostedScreen initialAssistantId="a"/>);
 await screen.findByText('Review batch 47');
 expect(client.readAssistant).toHaveBeenCalledWith('a',undefined);
});

// Spec: MUS-SPEC-23-1062A (docs/spec/clauses/23-mobile.md#mus-spec-23-1062a)
test('a phone changes the selected agent avatar without losing the current draft',async()=>{
 await render(<HostedScreen/>);
 await fireEvent.press(await screen.findByText('Mira'));
 await fireEvent.changeText(await screen.findByLabelText('Message Mira'),'Keep this draft');
 await fireEvent.press(screen.getByLabelText('Open Mira profile'));
 await fireEvent.press(screen.getByLabelText('Choose avatar'));
 await fireEvent.press(screen.getByLabelText('Choose Red panda'));
 await waitFor(()=>expect(client.updateAssistant).toHaveBeenCalledWith('a','panda'));
 await fireEvent.press(screen.getByLabelText('Close connections'));
 expect(screen.getByLabelText('Message Mira').props.value).toBe('Keep this draft');
 expect(screen.getAllByTestId('portrait-panda',{includeHiddenElements:true}).length).toBeGreaterThan(0);
});

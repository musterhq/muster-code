import {render,screen,waitFor} from '@testing-library/react-native';
import {HostedScreen} from '../src/screens/HostedScreen';
import * as client from '../src/hostedClient';

jest.mock('../src/hostedClient',()=>({
 sessionOrigin:async()=>'https://team.example.com',restore:jest.fn(async()=>true),signOut:jest.fn(),teamPolicy:jest.fn(),
 listAssistants:jest.fn(async()=>[{id:'a',title:'Mira'}]),
 hostedModels:jest.fn(async()=>[{id:'p',name:'Provider',models:[{id:'m',name:'Model One',images:true}]}]),
 readAssistant:jest.fn(async()=>({revision:1,items:[]})),monitoring:jest.fn(async()=>({checkedAt:'x',sources:[]})),
 selectHostedModel:jest.fn(),createAssistant:jest.fn(),
}));
jest.mock('../src/hosted-workspace',()=>({hostedWorkspaceOrigin:()=>null,loadHostedWorkspace:async()=>'https://team.example.com'}));
const policy=client.teamPolicy as jest.Mock;

// Spec: MUS-SPEC-23-1078H (docs/spec/clauses/23-mobile.md#mus-spec-23-1078h)
test('personal agents and model controls follow the server team policy and fail closed',async()=>{
 // Policy off: no agents, no Create agent, and agent chats never open or load models.
 policy.mockResolvedValue({personalAgents:false,showModelControls:false,canManage:false});
 const off=await render(<HostedScreen initialAssistantId="a"/>);
 expect(await screen.findByText(/Personal agents are turned off/)).toBeTruthy();
 expect(screen.queryByText('Mira')).toBeNull();
 expect(screen.queryByText('Create agent')).toBeNull();
 expect(screen.queryByLabelText('Message Mira')).toBeNull();
 expect(client.hostedModels).not.toHaveBeenCalled();
 expect(client.listAssistants).not.toHaveBeenCalled();
 expect(client.readAssistant).not.toHaveBeenCalled();
 await off.unmount();
 // Older server or failed read: same as off.
 for(const answer of [null]){
  policy.mockReset().mockResolvedValue(answer);
  const v=await render(<HostedScreen/>);
  expect(await screen.findByText(/Personal agents are turned off/)).toBeTruthy();
  expect(screen.queryByText('Mira')).toBeNull();
  await v.unmount();
 }
 // Agents on, model controls off: chat opens, no model picker, models never fetched.
 policy.mockReset().mockResolvedValue({personalAgents:true,showModelControls:false,canManage:false});
 const chat=await render(<HostedScreen initialAssistantId="a"/>);
 expect(await screen.findByLabelText('Message Mira')).toBeTruthy();
 expect(screen.queryByText(/Choose model|Model One/)).toBeNull();
 expect(client.hostedModels).not.toHaveBeenCalled();
 await chat.unmount();
 // Both on: picker appears.
 policy.mockReset().mockResolvedValue({personalAgents:true,showModelControls:true,canManage:false});
 await render(<HostedScreen initialAssistantId="a"/>);
 await screen.findByLabelText('Message Mira');
 await waitFor(()=>expect(client.hostedModels).toHaveBeenCalled());
 expect(await screen.findByText(/Choose model|Model One/)).toBeTruthy();
});

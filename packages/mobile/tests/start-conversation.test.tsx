import {act, fireEvent, render, screen} from '@testing-library/react-native';
import {StartConversation} from '../src/screens/StartConversation';
import {fakeConnection} from './fake-connection';

// Spec: MUS-SPEC-23-1047B (docs/spec/clauses/23-mobile.md#mus-spec-23-1047b)
test('start conversation loads the default model and sends the first prompt', async () => {
  const connection=fakeConnection({'chat.options':{places:[],providers:[{id:'p',name:'Local',models:[{id:'m',name:'Fast'}]}]},'chat.create':{chat:{id:'c1'}},'chat.send':{}}),created=jest.fn(),options=jest.fn();
  await render(<StartConversation connection={connection} onCreated={created} onOptions={options}/>);
  await screen.findByText('Local · Fast');
  await fireEvent.changeText(screen.getByLabelText('Message'),'Review the open changes');
  await act(async()=>{await fireEvent.press(screen.getByLabelText('Send'));});
  expect(connection.calls.map(call=>call.method)).toEqual(['chat.options','chat.create','chat.send']);
  expect(created).toHaveBeenCalledWith('c1');
  await fireEvent.press(screen.getByLabelText('Conversation options')); expect(options).toHaveBeenCalledTimes(1);
});

// Spec: MUS-SPEC-23-1057C (docs/spec/clauses/23-mobile.md#mus-spec-23-1057c)
test('start conversation lets the person choose a provider model before sending without losing the prompt', async()=>{
 const connection=fakeConnection({'chat.options':{places:[],providers:[{id:'codex',name:'Codex',models:[{id:'gpt-5.6-terra',name:'Terra'}]},{id:'executor',name:'Executor',models:[{id:'fast',name:'Fast'}]}]},'chat.create':{chat:{id:'c2'}},'chat.send':{}}),created=jest.fn();
 await render(<StartConversation connection={connection} onCreated={created} onOptions={()=>undefined}/>);
 await screen.findByText('Executor · Fast'); await fireEvent.changeText(screen.getByLabelText('Message'),'Keep this prompt'); await fireEvent.press(screen.getByLabelText('Model Executor · Fast')); await fireEvent.changeText(screen.getByLabelText('Search models'),'Terra'); await fireEvent.press(screen.getByLabelText('Codex · Terra')); expect(screen.getByLabelText('Message').props.value).toBe('Keep this prompt');
});

// Spec: MUS-SPEC-23-1073A (docs/spec/clauses/23-mobile.md#mus-spec-23-1073a)
test('long provider names leave room for Options and keep the full model accessible',async()=>{
 const options=jest.fn(),name='Provider (personal account sign-in)',model='Long context coding model';
 const connection=fakeConnection({'chat.options':{places:[],providers:[{id:'p',name,models:[{id:'m',name:model}]}]}});
 await render(<StartConversation connection={connection} onCreated={jest.fn()} onOptions={options}/>);
 const trigger=await screen.findByLabelText('Model '+name+' · '+model);
 expect(trigger).toHaveStyle({flexShrink:1,minWidth:0});
 const button=screen.getByLabelText('Conversation options');
 expect(button).toHaveStyle({flexShrink:0,minHeight:44});
 await fireEvent.press(button);
 expect(options).toHaveBeenCalledTimes(1);
 await fireEvent.press(trigger);
 expect(await screen.findByLabelText('Search models')).toBeTruthy();
});

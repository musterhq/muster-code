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

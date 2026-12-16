import {act, fireEvent, render, screen} from '@testing-library/react-native';
import {ChatScreen} from '../src/screens/ChatScreen';
import type {MobileChat, MobileItem} from '../src/shared';
import {fakeConnection, layOutRows, layOutTimeline} from './fake-connection';

const chat = (status: MobileChat['status'] = 'idle'): MobileChat => ({id: 'c1', title: 'Release notes', status, updatedAt: '2026-11-10T10:00:00.000Z', place: null, needsYou: 0});
const at = '2026-11-10T10:00:00.000Z';

// Spec: MUS-SPEC-23-4D (docs/spec/clauses/23-mobile.md#mus-spec-23-4d)
test('streams a reply, sends when idle and steers while running', async () => {
  const connection = fakeConnection({'chat.open': {chat: chat(), items: [], revision: 1}, 'chat.send': {runId: 'r1'}, 'chat.steer': {steered: true}});
  await render(<ChatScreen connection={connection} chatId="c1" />);
  await layOutTimeline();
  expect(await screen.findByText('Release notes')).toBeTruthy();
  await fireEvent.changeText(screen.getByPlaceholderText('Message'), 'write the notes');
  await fireEvent.press(screen.getByRole('button', {name: 'Send'}));
  await act(async () => undefined);
  expect(connection.calls.find(call => call.method === 'chat.send')?.params).toMatchObject({id: 'c1', text: 'write the notes'});
  expect(screen.getByPlaceholderText('Message').props.value).toBe('');
  const reply = (text: string): MobileItem => ({id: 'm1', kind: 'assistant', text, createdAt: at});
  await act(async () => {
    connection.emit({type: 'chats', chats: [chat('running')]});
    connection.emit({type: 'items', chatId: 'c1', items: [{id: 'u1', kind: 'user', text: 'write the notes', createdAt: at}, reply('Hello ')], revision: 2});
    connection.emit({type: 'items', chatId: 'c1', items: [reply('Hello world')], revision: 3});
  });
  expect(await screen.findByText('Hello world')).toBeTruthy();
  expect(await screen.findByText('write the notes')).toBeTruthy();
  await fireEvent.changeText(screen.getByPlaceholderText('Steer the agent'), 'also add dates');
  await fireEvent.press(screen.getByRole('button', {name: 'Steer'}));
  await act(async () => undefined);
  expect(connection.calls.find(call => call.method === 'chat.steer')?.params).toMatchObject({id: 'c1', text: 'also add dates'});
});

const approval: MobileItem = {id: 'a1', kind: 'approval', text: 'Approve command', status: 'pending', createdAt: at, approval: {kind: 'command', command: 'npm test', cwd: '/work'}};

// Spec: MUS-SPEC-23-4E (docs/spec/clauses/23-mobile.md#mus-spec-23-4e)
test('approves or declines in place, and read-only hides the actions', async () => {
  const acting = fakeConnection({'chat.open': {chat: chat('waiting'), items: [approval], revision: 1}});
  const view = await render(<ChatScreen connection={acting} chatId="c1" />);
  await layOutTimeline();
  expect(await screen.findByText('npm test')).toBeTruthy();
  await layOutRows();
  await fireEvent.press(screen.getByText('Approve'));
  await act(async () => undefined);
  expect(acting.calls.find(call => call.method === 'approval.respond')?.params).toEqual({itemId: 'a1', decision: 'accept'});
  expect(await screen.findByText('Approved')).toBeTruthy();
  await view.unmount();
  const reader = fakeConnection({'chat.open': {chat: chat('waiting'), items: [approval], revision: 1}}, 'read-only');
  await render(<ChatScreen connection={reader} chatId="c1" />);
  await layOutTimeline();
  expect(await screen.findByText('npm test')).toBeTruthy();
  expect(screen.getAllByText('Read only: allow this phone to act in Settings on your computer').length).toBeGreaterThan(0);
  expect(screen.queryByText('Approve')).toBeNull();
  // v3: a watch-only phone gets one glass line instead of a field it can't use.
  expect(screen.queryByTestId('composer-input')).toBeNull();
});

// Spec: MUS-SPEC-23-12C (docs/spec/clauses/23-mobile.md#mus-spec-23-12c)
test('attaches a photo from the composer, uploads it in chunks and sends it with the message', async () => {
  const photo = new Uint8Array(70_000).map((_, index) => index % 251);
  const received: number[] = [];
  const connection = fakeConnection({
    'chat.open': {chat: chat(), items: [], revision: 1}, 'chat.send': {runId: 'r1'},
    'upload.start': {uploadId: 'u1', chunkBytes: 32 * 1024},
    'upload.chunk': (params: {offset: number; data: string}) => { received.push(params.offset); return {received: params.offset + Buffer.from(params.data, 'base64').length}; },
    'upload.finish': {attachment: {id: 'att-1', name: 'IMG_0042.jpg', mime: 'image/jpeg', size: photo.length, kind: 'image'}},
  });
  const pickAttachment = jest.fn(async (_source: 'photo' | 'camera' | 'file') => ({name: 'IMG_0042.jpg', mime: 'image/jpeg', bytes: photo}));
  await render(<ChatScreen connection={connection} chatId="c1" pickAttachment={pickAttachment} />);
  await layOutTimeline();
  expect(await screen.findByText('Release notes')).toBeTruthy();
  await fireEvent.press(screen.getByLabelText('Attach'));
  await fireEvent.press(screen.getByRole('button', {name: 'Photo'}));
  expect(await screen.findByText('IMG_0042.jpg')).toBeTruthy();
  expect(pickAttachment).toHaveBeenCalledWith('photo');
  expect(connection.calls.find(call => call.method === 'upload.start')?.params).toMatchObject({chatId: 'c1', name: 'IMG_0042.jpg', mime: 'image/jpeg', size: photo.length});
  expect(received).toEqual([0, 32 * 1024, 64 * 1024]);
  await fireEvent.changeText(screen.getByPlaceholderText('Message'), 'what is this?');
  await fireEvent.press(screen.getByRole('button', {name: 'Send'}));
  await act(async () => undefined);
  expect(connection.calls.find(call => call.method === 'chat.send')?.params).toMatchObject({id: 'c1', text: 'what is this?', attachmentIds: ['att-1']});
  expect(screen.queryByText('IMG_0042.jpg')).toBeNull();
});

// Spec: MUS-SPEC-23-1002B (docs/spec/clauses/23-mobile.md#mus-spec-23-1002b)
test('the project composer tags agents and shows named replies',async()=>{
  const connection=fakeConnection({'chat.open':{chat:{...chat(),projectId:'p'},items:[],revision:1},
    'chat.agents':{agents:[{id:'a',name:'Alex'},{id:'b',name:'Robin'}]},'chat.group':{count:2}});
  await render(<ChatScreen connection={connection} chatId="c1"/>);
  await layOutTimeline();
  const input=screen.getByTestId('composer-input');
  await fireEvent.changeText(input,'@Al');
  await fireEvent.press(await screen.findByRole('button',{name:'Mention Alex'}));
  await fireEvent.changeText(input,'@Alex @Ro');
  await fireEvent.press(await screen.findByRole('button',{name:'Mention Robin'}));
  await fireEvent.changeText(input,'@Alex @Robin Count orders');
  await fireEvent.press(screen.getByRole('button',{name:'Send'}));
  expect(connection.calls.find(c=>c.method==='chat.group')?.params).toMatchObject({id:'c1',text:'@Alex @Robin Count orders',memberIds:['a','b']});
  expect(connection.calls.some(c=>c.method==='chat.send')).toBe(false);
  await act(async()=>connection.emit({type:'items',chatId:'c1',revision:2,items:[{id:'reply',kind:'assistant',createdAt:at,agentName:'Robin',text:'Ten orders.'}]}));
  expect(await screen.findByText('Robin')).toBeTruthy();
});

// Spec: MUS-SPEC-23-1011A (docs/spec/clauses/23-mobile.md#mus-spec-23-1011a)
test('an ordinary reopened conversation opens the selected diff without losing the draft',async()=>{
  for(const access of ['act','read-only'] as const){
    const files=['old.ts','src/app.ts','src/ui/app.ts','src/lib.ts','src/test.ts'].map((path,i)=>({path,status:'modified',adds:3,dels:1,state:i?'review':'undone'}));
    const connection=fakeConnection({'chat.open':{chat:chat('completed'),items:[{id:'ok',kind:'assistant',text:'Done',createdAt:at}],revision:1},'changes.list':{runId:'r1',files,truncated:false}},access);
    const review=jest.fn(),diff=jest.fn();
    const view=await render(<ChatScreen chatId="c1" connection={connection} onReview={review} onDiff={diff}/>);
    await layOutTimeline();
    if(access==='act')await fireEvent.changeText(screen.getByTestId('composer-input'),'Keep this draft');
    await fireEvent.press(await screen.findByLabelText('Review src/ui/app.ts'));
    expect(diff).toHaveBeenCalledWith('src/ui/app.ts');
    expect(screen.queryByLabelText('Review old.ts')).toBeNull();
    expect(screen.queryByLabelText('Review src/test.ts')).toBeNull();
    await fireEvent.press(screen.getByLabelText('Review all 4 files'));
    expect(review).toHaveBeenCalledTimes(1);
    if(access==='act')expect(screen.getByTestId('composer-input').props.value).toBe('Keep this draft');
    await view.unmount();
  }
});

// Spec: MUS-SPEC-23-1066A (docs/spec/clauses/23-mobile.md#mus-spec-23-1066a)
test('untagged project messages use the lead and preserve drafts when no lead is available',async()=>{
  for(const ready of [true,false]){
    const connection=fakeConnection({'chat.open':{chat:{...chat(),projectId:'p'},items:[],revision:1},
      'chat.agents':{group:true,agents:[{id:'a',name:'Mira'}],...(ready?{lead:{id:'a',name:'Mira'}}:{reason:'Select a lead'})},'chat.group':{count:1}});
    const ui=await render(<ChatScreen connection={connection} chatId="c1"/>);
    await layOutTimeline();
    await screen.findByText(ready?'Lead · Mira':'Select a lead');
    await fireEvent.changeText(screen.getByTestId('composer-input'),'Are checkout retries safe?');
    await fireEvent.press(screen.getByRole('button',{name:'Send'}));
    const messages=connection.calls.filter(c=>c.method==='chat.group');
    expect(messages.length).toBe(ready?1:0);
    if(ready)expect(messages[0]?.params).toMatchObject({memberIds:[],text:'Are checkout retries safe?'});
    else expect(screen.getByTestId('composer-input').props.value).toBe('Are checkout retries safe?');
    expect(connection.calls.some(c=>c.method==='chat.send')).toBe(false);
    await ui.unmount();
  }
});

import {act, fireEvent, render, screen, waitFor} from '@testing-library/react-native';
import {Linking, Share} from 'react-native';
import * as Haptics from 'expo-haptics';
import {ChatScreen} from '../src/screens/ChatScreen';
import type {MobileChat, MobileItem} from '../src/shared';
import {fakeConnection, layOutRows, layOutTimeline} from './fake-connection';

const chat = (status: MobileChat['status']): MobileChat => ({id: 'c1', title: 'Migrate session store', status, updatedAt: '2026-11-15T10:04:00.000Z', place: 'atlas-api', needsYou: 0});
const at = (second: number) => new Date(Date.UTC(2026, 10, 15, 10, 0, second)).toISOString();
const items: MobileItem[] = [
  {id: 'u1', kind: 'user', text: 'Move the store to Streams', createdAt: at(0)},
  {id: 'r1', kind: 'reasoning', text: 'Reading the store', createdAt: at(2)},
  {id: 't1', kind: 'tool', text: 'Read src/session/store.ts', status: 'completed', createdAt: at(10)},
  {id: 't2', kind: 'tool', text: 'Edited src/session/store.ts', status: 'completed', createdAt: at(60)},
  {id: 't3', kind: 'tool', text: 'Running the session tests', status: 'inProgress', createdAt: at(134)},
  {id: 'm1', kind: 'assistant', text: 'Appends now go through XADD', createdAt: at(135)},
];
const open = (status: MobileChat['status'], list = items) => ({chat: chat(status), items: list, revision: 1, seq: 1});
const press = (label: string | RegExp) => fireEvent.press(screen.getByRole('button', {name: label}));

// Spec: MUS-SPEC-23-24C (docs/spec/clauses/23-mobile.md#mus-spec-23-24c)
test('a turn’s steps fold into one capsule, the live line names the running step, and a finished run shows its summary', async () => {
  const connection = fakeConnection({'chat.open': open('running'), 'changes.list': {runId: 'run-1', files: [{path: 'src/session/store.ts', status: 'modified', adds: 3, dels: 1, state: 'review', afterHash: 'a'.repeat(40)}], truncated: false}});
  const review = jest.fn();
  await render(<ChatScreen connection={connection} chatId="c1" onReview={review} />);
  await layOutTimeline();
  await layOutRows();
  expect(await screen.findByText('Appends now go through XADD')).toBeTruthy();
  expect(screen.getByRole('button', {name: /^Working, 4 steps/})).toBeTruthy();
  expect(screen.queryByText('Read src/session/store.ts')).toBeNull();
  expect(screen.getByTestId('now-line')).toHaveTextContent('Running the session tests');
  expect(screen.getByTestId('caret')).toBeTruthy();
  await press(/^Working, 4 steps/);
  await layOutRows();
  expect(screen.getByText('Read src/session/store.ts')).toBeTruthy();
  expect(screen.getByText('Edited src/session/store.ts')).toBeTruthy();

  (Haptics.notificationAsync as jest.Mock).mockClear();
  await act(async () => {
    connection.emit({type: 'delta', chatId: 'c1', seq: 2, ops: [{id: 't3', status: 'completed'}]});
    connection.emit({type: 'chats', chats: [chat('completed')]});
  });
  await layOutRows();
  await waitFor(() => expect(screen.getByText('Run finished')).toBeTruthy());
  expect(screen.queryByTestId('now-line')).toBeNull();
  expect(screen.queryByTestId('caret')).toBeNull();
  expect(screen.getByRole('button', {name: /^Worked 2m 14s, 4 steps/})).toBeTruthy();
  expect(screen.getByText('1 file changed')).toBeTruthy();
  await press('Review');
  expect(review).toHaveBeenCalled();
  expect((Haptics.notificationAsync as jest.Mock).mock.calls.filter(([kind]) => kind === 'success')).toHaveLength(1);
});

// Spec: MUS-SPEC-23-24D (docs/spec/clauses/23-mobile.md#mus-spec-23-24d)
test('while a turn runs Send becomes Stop, and Stop stops the turn on the computer with a light tap', async () => {
  const connection = fakeConnection({'chat.open': open('running'), 'chat.stop': {}, 'changes.list': {runId: null, files: [], truncated: false}});
  await render(<ChatScreen connection={connection} chatId="c1" />);
  await layOutTimeline();
  await screen.findByText('Migrate session store');
  expect(screen.queryByText(/Working ·/)).toBeNull();
  expect(screen.queryByRole('button', {name: 'Send'})).toBeNull();
  (Haptics.impactAsync as jest.Mock).mockClear();
  await press('Stop');
  await act(async () => undefined);
  expect(connection.calls).toContainEqual({method: 'chat.stop', params: {id: 'c1'}});
  expect(Haptics.impactAsync).toHaveBeenCalledWith('light');
  await fireEvent.changeText(screen.getByTestId('composer-input'), 'also keep the old keys');
  expect(screen.getByRole('button', {name: 'Steer'})).toBeTruthy();
  expect(screen.queryByRole('button', {name: 'Stop'})).toBeNull();
  expect(screen.getByText(/goes to the running turn/i)).toBeTruthy();
});

// Spec: MUS-SPEC-23-24E (docs/spec/clauses/23-mobile.md#mus-spec-23-24e)
test('the composer opens attachments on demand and keeps the model with send', async () => {
  const connection = fakeConnection({'chat.open': open('completed', items.slice(0, 1)), 'changes.list': {runId: null, files: [], truncated: false}});
  await render(<ChatScreen connection={connection} chatId="c1" pickAttachment={async () => null} />);
  await layOutTimeline();
  await screen.findByText('Migrate session store');
  expect(screen.getByRole('button', {name: 'Attach'})).toBeTruthy();
  expect(screen.getByRole('button', {name: 'Send'})).toBeTruthy();
  for (const chip of ['Photo', 'Camera', 'File']) expect(screen.queryByRole('button', {name: chip})).toBeNull();
  await fireEvent(screen.getByTestId('composer-input'), 'focus');
  expect(screen.queryByRole('button',{name:'Photo'})).toBeNull();
  await press('Attach');
  for (const chip of ['Photo', 'Camera', 'File']) expect(screen.getByRole('button', {name: chip})).toBeTruthy();
  await press('Attach');
  for (const chip of ['Photo', 'Camera', 'File']) expect(screen.queryByRole('button', {name: chip})).toBeNull();
});

// Spec: MUS-SPEC-23-24Q (docs/spec/clauses/23-mobile.md#mus-spec-23-24q)
test('long work labels stay inside the mobile capsule and keep the step count visible', async () => {
  const long = 'Read the very long generated source path without moving the capsule outside the chat column';
  const connection = fakeConnection({'chat.open': open('completed', [
    {id: 'u1', kind: 'user', text: 'Inspect it', createdAt: at(0)},
    {id: 't1', kind: 'tool', text: long, status: 'completed', createdAt: at(2)},
  ]), 'changes.list': {runId: null, files: []}});
  await render(<ChatScreen connection={connection} chatId="c1" />);
  await layOutTimeline();
  await layOutRows();
  await press(/^Worked/);
  const label = screen.getByText(long);
  expect(label.props.style).toEqual(expect.objectContaining({flexShrink: 1, minWidth: 0}));
  expect(screen.getByRole('button', {name: /^Worked 2s, 1 step/})).toBeTruthy();
});

// Spec: MUS-SPEC-23-1022A (docs/spec/clauses/23-mobile.md#mus-spec-23-1022a)
test('a person can share an assistant reply through the native chooser', async () => {
  const connection = fakeConnection({'chat.open': open('completed', [
    {id: 'u1', kind: 'user', text: 'Inspect it', createdAt: at(0)},
    {id: 'm1', kind: 'assistant', text: 'The inspection is complete.', createdAt: at(2)},
  ]), 'changes.list': {runId: null, files: []}});
  const share = jest.spyOn(Share, 'share').mockResolvedValue({action: 'sharedAction'} as never);
  await render(<ChatScreen connection={connection} chatId="c1" />);
  await layOutTimeline();
  await layOutRows();
  await screen.findByText('The inspection is complete.');
  await press('Share reply');
  expect(share).toHaveBeenCalledWith({message: 'The inspection is complete.', title: 'Muster'});
  share.mockRestore();
});

// Spec: MUS-SPEC-23-1049B (docs/spec/clauses/23-mobile.md#mus-spec-23-1049b)
test('project chat mention affordance appends to the draft and groups selected agents once', async () => {
  const project={...chat('completed'), projectId:'project-1'};
  const connection=fakeConnection({'chat.open':{chat:project,items:[],revision:1,seq:0},'changes.list':{runId:null,files:[]},'chat.agents':{agents:[{id:'mira',name:'Mira',title:'Reviewer'}]},'chat.group':{}});
  await render(<ChatScreen connection={connection} chatId="c1"/>);
  await layOutTimeline();
  await fireEvent.changeText(screen.getByTestId('composer-input'),'Review the failing test');
  await fireEvent.press(screen.getByLabelText('Mention agent'));
  expect(screen.getByTestId('composer-input').props.value).toBe('Review the failing test @');
  await fireEvent.press(await screen.findByLabelText('Mention Mira'));
  expect(screen.getByTestId('composer-input').props.value).toBe('Review the failing test @Mira ');
  await fireEvent.press(screen.getByRole('button',{name:'Send'}));
  expect(connection.calls.filter(call=>call.method==='chat.group')).toHaveLength(1);
  expect(connection.calls.find(call=>call.method==='chat.group')?.params).toMatchObject({memberIds:['mira']});
});

// Spec: MUS-SPEC-23-1043D (docs/spec/clauses/23-mobile.md#mus-spec-23-1043d)
test('a phone opens a linked PR beside its chat without navigating away or losing the draft', async()=>{
 const external=jest.spyOn(Linking,'openURL').mockResolvedValue(undefined);
 const text='Review [PR #1033](https://github.com/musterhq/muster-code/pull/1033).';
 const connection=fakeConnection({
   'chat.open':open('idle',[{id:'pr',kind:'assistant',text,createdAt:at(1)}]),
   'pr.review':{number:1033,title:'Connect hosted assistants',body:'Changes ready.',state:'open',draft:true,author:'Sam',headRef:'mobile',baseRef:'main',additions:45,deletions:6,changedFiles:2,checks:[],files:[],truncated:false}
 });
 try{
   await render(<ChatScreen connection={connection} chatId="c1"/>);
   await layOutTimeline();await layOutRows();
   await fireEvent.changeText(screen.getByTestId('composer-input'),'Keep this draft');
   await fireEvent.press(await screen.findByRole('link',{name:'PR #1033'}));
   expect(external).not.toHaveBeenCalled();
   expect(await screen.findByText('Connect hosted assistants')).toBeTruthy();
   expect(connection.calls.find(c=>c.method==='pr.review')?.params).toEqual({chatId:'c1',repo:'musterhq/muster-code',number:1033});
   await press('Close pull request review');
   expect(screen.getByTestId('composer-input').props.value).toBe('Keep this draft');
 }finally{external.mockRestore();}
});

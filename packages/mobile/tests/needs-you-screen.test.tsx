import {act, fireEvent, render, screen} from '@testing-library/react-native';
import {NeedsYouScreen} from '../src/screens/NeedsYouScreen';
import type {MobileNeed} from '../src/shared';
import {fakeConnection} from './fake-connection';

const at = '2026-11-10T10:00:00.000Z';
const deploy: MobileNeed = {chatId: 'c1', chatTitle: 'Deploy', itemId: 'a1', kind: 'approval', summary: 'make deploy', createdAt: at, approval: {kind: 'command', command: 'make deploy'}};
const naming: MobileNeed = {chatId: 'c2', chatTitle: 'Naming', itemId: 'q-item', kind: 'question', summary: 'Which one?', createdAt: at,
  questions: [{id: 'q1', header: 'Pick', question: 'Which one?', options: [{label: 'A'}, {label: 'B'}], allowCustomAnswer: false, multiSelect: false}]};

// Spec: MUS-SPEC-23-4F (docs/spec/clauses/23-mobile.md#mus-spec-23-4f)
test('the needs-you feed answers a question without opening the chat', async () => {
  const connection = fakeConnection({'needs.list': {needs: [deploy, naming]}});
  await render(<NeedsYouScreen connection={connection} />);
  expect(await screen.findByText(/Deploy/)).toBeTruthy();
  expect(screen.getByText('Naming')).toBeTruthy();
  expect(screen.getByText('make deploy')).toBeTruthy();
  await fireEvent.press(screen.getByText('B'));
  await act(async () => undefined);
  expect(connection.calls.find(call => call.method === 'question.respond')?.params).toEqual({itemId: 'q-item', answers: {q1: ['B']}});
  await act(async () => { connection.emit({type: 'needs', needs: [deploy]}); });
  expect(screen.queryByText('Naming')).toBeNull();
  expect(screen.getByText(/Deploy/)).toBeTruthy();
});

// Spec: MUS-SPEC-23-989B (docs/spec/clauses/23-mobile.md#mus-spec-23-989b)
test('a late initial list cannot restore an answered request or carry access to a new connection',async()=>{
  let release!:(value:{needs:MobileNeed[]})=>void;
  const first=fakeConnection({'needs.list':()=>new Promise(resolve=>{release=resolve;})});
  const view=await render(<NeedsYouScreen connection={first}/>);
  await act(async()=>first.emit({type:'needs',needs:[]}));
  await act(async()=>release({needs:[deploy]}));
  expect(screen.queryByText('make deploy')).toBeNull();
  const next=fakeConnection({'needs.list':{needs:[deploy]}},'read-only');
  await view.rerender(<NeedsYouScreen connection={next}/>);
  expect(await screen.findByText('make deploy')).toBeTruthy();
  expect(screen.queryByText('Approve')).toBeNull();
});

// Spec: MUS-SPEC-23-989D (docs/spec/clauses/23-mobile.md#mus-spec-23-989d)
test('a custom phone answer is sent once until a reply arrives and can retry a failed send',async()=>{
  const ask={...naming,questions:[{id:'name',header:'Report',question:'Choose a name',options:[],allowCustomAnswer:true,multiSelect:false}]};
  let complete!:(value:unknown)=>void,fail!:(err:Error)=>void;
  const source=fakeConnection({'needs.list':{needs:[ask]},'question.respond':()=>new Promise((resolve,reject)=>{complete=resolve;fail=reject;})});
  await render(<NeedsYouScreen connection={source}/>);
  const field=await screen.findByPlaceholderText('Your own answer');
  await fireEvent.changeText(field,'  orders.md  ');
  const submit=screen.getByText('Send answers');
  await fireEvent.press(submit);await fireEvent.press(submit);
  const sent=()=>source.calls.filter(c=>c.method==='question.respond');
  expect(sent()).toHaveLength(1);
  expect(sent()[0]?.params).toEqual({itemId:'q-item',answers:{name:['orders.md']}});
  await act(async()=>fail(new Error('Disconnected')));
  expect(await screen.findByText('Disconnected')).toBeTruthy();
  await fireEvent.press(screen.getByText('Send answers'));
  await act(async()=>complete({}));
  expect(sent()).toHaveLength(2);
  expect(await screen.findByText('Answered')).toBeTruthy();
  expect(screen.queryByText('Send answers')).toBeNull();
});

// Spec: MUS-SPEC-23-1016B (docs/spec/clauses/23-mobile.md#mus-spec-23-1016b)
test('an assistant routine shows its prompt and offers one decision on the phone',async()=>{
 const routine={chatId:'c1',chatTitle:'Mira',itemId:'gate1',kind:'routine',summary:'Invoice review',createdAt:at,routine:{prompt:'Review INV-42',access:'workspace'}};
 const connection=fakeConnection({'needs.list':{needs:[routine]},'routine.respond':{ok:true}});
 await render(<NeedsYouScreen connection={connection}/>);
 expect(await screen.findByText('Review INV-42')).toBeTruthy();
 expect(screen.getByText(/Workspace/)).toBeTruthy();
 await fireEvent.press(screen.getByText('Run once'));
 expect(connection.calls.filter(c=>c.method==='routine.respond').map(c=>c.params)).toEqual([{id:'gate1',approve:true}]);
});

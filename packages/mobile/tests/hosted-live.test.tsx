import {act,render,screen} from '@testing-library/react-native';
import {WorkspaceList,WorkspaceScreen} from '../src/screens/WorkspaceScreen';
import {changesWorkspace,hostedLiveState,startHostedLive,stopHostedLive,watchHostedLive,type LiveEnvironment} from '../src/hostedLive';
import * as client from '../src/hostedClient';
import type {SocketLike} from '../../agent-app/src/shared/mobile/client';

jest.mock('expo-secure-store',()=>({getItemAsync:jest.fn(async()=>null),setItemAsync:jest.fn(async()=>undefined),deleteItemAsync:jest.fn(async()=>undefined)}));
jest.mock('../src/hostedClient',()=>({
 workspaces:jest.fn(),workspaceTickets:jest.fn(),workspaceReview:jest.fn(),sessionOrigin:jest.fn(async()=>null),onSessionChange:jest.fn(),
 mintEventsTicket:jest.fn(),eventsAddress:jest.fn(),
}));
const api=client as jest.Mocked<typeof client>;
class FakeSocket implements SocketLike{
 onopen:SocketLike['onopen']=null;onmessage:SocketLike['onmessage']=null;onclose:SocketLike['onclose']=null;onerror:SocketLike['onerror']=null;closed=false;
 constructor(readonly url:string){}
 send(){}
 close(){this.closed=true;}
}
const flush=async()=>{for(let i=0;i<20;i++)await act(async()=>{await new Promise(r=>setTimeout(r,0));});};
const finance={id:'p1',name:'Finance',role:'editor' as const,waiting:0};
const ticket=(id:string,title:string,state='running')=>({id,title,state,revision:1,updatedAt:'2026-12-23T10:00:00Z'});

/** A controllable stand-in for the foreground state and the hosted session. */
function environment(){
 let session=true,app='active';
 const sessionListeners=new Set<()=>void>(),appListeners=new Set<(s:string)=>void>(),log:string[]=[];
 const env:LiveEnvironment={
  hasSession:async()=>session,onSessionChange:l=>{sessionListeners.add(l);return()=>{sessionListeners.delete(l);};},
  onAppState:l=>{appListeners.add(l);return()=>{appListeners.delete(l);};},appState:()=>app,
  start:()=>log.push('start'),stop:()=>log.push('stop'),
 };
 return {env,log,
  signOut:async()=>{session=false;sessionListeners.forEach(l=>l());await flush();},
  signIn:async()=>{session=true;sessionListeners.forEach(l=>l());await flush();},
  appTo:async(next:string)=>{app=next;appListeners.forEach(l=>l(next));await flush();}};
}

// Spec: MUS-SPEC-13-1270A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1270a)
test('the hosted events connection starts with a signed-in foreground session and stops in the background or on sign-out',async()=>{
 const live=environment();
 const stop=watchHostedLive(live.env);
 await flush();
 expect(live.log).toEqual(['start']);
 await live.appTo('background');
 expect(live.log.at(-1)).toBe('stop');
 await live.appTo('active');
 expect(live.log.at(-1)).toBe('start');
 await live.signOut();
 expect(live.log.at(-1)).toBe('stop');
 await live.signIn();
 expect(live.log.at(-1)).toBe('start');
 stop();
 expect(live.log.at(-1)).toBe('stop');
});

// Spec: MUS-SPEC-13-1270B (docs/spec/clauses/13-muster-server.md#mus-spec-13-1270b)
test('a ticket change pushed by the server refreshes the open workspace and the workspace list before the next poll',async()=>{
 api.workspaces.mockResolvedValue([finance]);
 api.workspaceTickets.mockResolvedValue([ticket('t1','Resolve a supplier invoice')]);
 const sockets:FakeSocket[]=[];
 startHostedLive({mint:async()=>({ticket:'mt_x'}),address:async()=>'wss://muster.example/events?ticket=mt_x',socket:url=>{const s=new FakeSocket(url);sockets.push(s);return s;},delay:()=>new Promise<void>(()=>undefined)});
 await flush();
 await render(<><WorkspaceList onOpen={()=>undefined}/><WorkspaceScreen projectId="p1"/></>);
 await flush();
 await act(async()=>{sockets[0]!.onopen?.({});});
 expect(hostedLiveState()).toBe('live');
 expect(screen.getByText('Resolve a supplier invoice')).toBeTruthy();
 const calls=api.workspaceTickets.mock.calls.length;
 // The server finishes another ticket and says so; the phone must not wait for its 30-second poll.
 api.workspaces.mockResolvedValue([{...finance,waiting:1}]);
 api.workspaceTickets.mockResolvedValue([ticket('t1','Resolve a supplier invoice','verified'),ticket('t2','Check travel receipts','review')]);
 await act(async()=>{sockets[0]!.onmessage?.({data:JSON.stringify({type:'projectChanged',projectId:'p1',taskId:'t2'})});});
 await act(async()=>{await new Promise(r=>setTimeout(r,600));});
 await flush();
 expect(api.workspaceTickets.mock.calls.length).toBeGreaterThan(calls);
 expect(await screen.findByText('Check travel receipts')).toBeTruthy();
 expect(screen.getByLabelText('Finance, 1 waiting for you')).toBeTruthy();
 // A change in another workspace does not refresh this one.
 expect(changesWorkspace({type:'projectChanged',projectId:'p9'},'p1')).toBe(false);
 expect(changesWorkspace({type:'projectChanged',projectId:'p1'},'p1')).toBe(true);
 // The socket drops: the screen says live updates paused, and the poll still covers it.
 await act(async()=>{sockets[0]!.onclose?.({});});
 expect(await screen.findAllByText(/Live updates paused/)).toHaveLength(2);
 stopHostedLive();
});

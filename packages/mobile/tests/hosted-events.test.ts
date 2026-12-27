jest.mock('expo-secure-store',()=>({getItemAsync:jest.fn(),setItemAsync:jest.fn(),deleteItemAsync:jest.fn()}));
import * as SecureStore from 'expo-secure-store';
import {eventsAddress,mintEventsTicket} from '../src/hostedClient';
import {startHostedEvents} from '../src/hostedEvents';
import type {SocketLike} from '../../agent-app/src/shared/mobile/client';

const get=SecureStore.getItemAsync as jest.Mock;
const TOKEN='long-lived-secret-token-value';
const json=(value:unknown)=>new Response(JSON.stringify(value),{status:200,headers:{'content-type':'application/json'}});
class FakeSocket implements SocketLike{
  onopen:SocketLike['onopen']=null;onmessage:SocketLike['onmessage']=null;onclose:SocketLike['onclose']=null;onerror:SocketLike['onerror']=null;closed=false;
  constructor(readonly url:string){}
  send(){}
  close(){this.closed=true;}
}
const flush=async()=>{for(let i=0;i<20;i++)await new Promise(r=>setTimeout(r,0));};

// Spec: MUS-SPEC-13-1265C (docs/spec/clauses/13-muster-server.md#mus-spec-13-1265c)
test('each connection uses a fresh ticket and the token never appears in the address',async()=>{
 get.mockResolvedValue(JSON.stringify({origin:'https://muster.example',token:TOKEN}));
 const tickets=['mt_'+'A'.repeat(43),'mt_'+'B'.repeat(43)];
 global.fetch=jest.fn(async()=>json({ok:true,value:{ticket:tickets.shift(),expiresInSeconds:30}})) as unknown as typeof fetch;
 const sockets:FakeSocket[]=[],events:unknown[]=[],states:string[]=[];
 const hosted=startHostedEvents({mint:mintEventsTicket,address:eventsAddress,socket:url=>{const s=new FakeSocket(url);sockets.push(s);return s;},
   onEvent:e=>events.push(e),onState:s=>states.push(s),delay:async()=>{}});
 await flush();
 expect(sockets).toHaveLength(1);
 sockets[0]!.onopen?.({});sockets[0]!.onmessage?.({data:JSON.stringify({type:'server:hello'})});
 expect(events).toEqual([{type:'server:hello'}]);
 sockets[0]!.onclose?.({});          // the connection drops
 await flush();
 expect(sockets).toHaveLength(2);
 hosted.stop();
 // One authenticated request per connection, each asking for a ticket with the token in the header only.
 const calls=(global.fetch as jest.Mock).mock.calls;
 expect(calls).toHaveLength(2);
 for(const [url,init] of calls){
  expect(url).toBe('https://muster.example/rpc');
  expect(JSON.parse(init.body).command).toBe('server.events.ticket');
  expect(init.headers.authorization).toBe('Bearer '+TOKEN);
 }
 // The addresses differ, carry only the ticket, and never the token.
 expect(sockets.map(s=>s.url)).toEqual(['wss://muster.example/events?ticket=mt_'+'A'.repeat(43),'wss://muster.example/events?ticket=mt_'+'B'.repeat(43)]);
 for(const s of sockets)expect(s.url).not.toContain(TOKEN);
 expect(sockets[1]!.closed).toBe(true);
 expect(states).toContain('live');
});
test('a signed-out phone and a server without tickets stop instead of retrying forever',async()=>{
 get.mockResolvedValue(JSON.stringify({origin:'https://muster.example',token:TOKEN}));
 global.fetch=jest.fn(async()=>new Response(JSON.stringify({ok:false,code:'unknown-command',error:'Unknown command'}),{status:400,headers:{'content-type':'application/json'}})) as unknown as typeof fetch;
 const states:string[]=[];
 startHostedEvents({mint:mintEventsTicket,address:eventsAddress,socket:()=>{throw Error('no socket expected');},onEvent:()=>{},onState:s=>states.push(s),delay:async()=>{}});
 await flush();
 expect(states).toEqual(['connecting','unsupported']);
 expect(global.fetch).toHaveBeenCalledTimes(1);
});

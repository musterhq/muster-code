jest.mock('expo-secure-store',()=>({getItemAsync:jest.fn(),setItemAsync:jest.fn(),deleteItemAsync:jest.fn()}));
const TICKET='mt_'+'C'.repeat(43);

describe('the live events address follows the server scheme',()=>{
 // The client keeps its signed-in session in memory, so each case loads a fresh copy of it.
 const addressFor=async(origin:string)=>{
  jest.resetModules();
  const SecureStore=require('expo-secure-store') as typeof import('expo-secure-store');
  (SecureStore.getItemAsync as jest.Mock).mockResolvedValue(JSON.stringify({origin,token:'long-lived-secret-token-value'}));
  const {eventsAddress}=require('../src/hostedClient') as typeof import('../src/hostedClient');
  return eventsAddress(TICKET);
 };
 test('an https server is reached over wss',async()=>{
  expect(await addressFor('https://muster.example')).toBe('wss://muster.example/events?ticket='+TICKET);
 });

 // Spec: MUS-SPEC-13-1278A (docs/spec/clauses/13-muster-server.md#mus-spec-13-1278a)
 test('a loopback http test server is reached over ws, not a garbled address',async()=>{
  expect(await addressFor('http://127.0.0.1:63456')).toBe('ws://127.0.0.1:63456/events?ticket='+TICKET);
 });
});

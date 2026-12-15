jest.mock('expo-secure-store',()=>({getItemAsync:jest.fn(),setItemAsync:jest.fn(),deleteItemAsync:jest.fn()}));
import * as SecureStore from 'expo-secure-store';
import {createAssistant,listAssistants,readAssistant,restore,sendAssistant,signIn,signOut} from '../src/hostedClient';
const get=SecureStore.getItemAsync as jest.Mock, set=SecureStore.setItemAsync as jest.Mock, del=SecureStore.deleteItemAsync as jest.Mock;
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
beforeEach(()=>{get.mockReset().mockResolvedValue(null);set.mockReset().mockResolvedValue(undefined);del.mockReset().mockResolvedValue(undefined);global.fetch=jest.fn();});

// Spec: MUS-SPEC-23-1024A (docs/spec/clauses/23-mobile.md#mus-spec-23-1024a)
test('a hosted assistant session survives reopen and clears credentials on sign out',async()=>{
 (global.fetch as jest.Mock).mockResolvedValueOnce(json({ok:true,token:'tok'}));
 await signIn('https://muster.example/','dhairya','secret');
 expect((global.fetch as jest.Mock).mock.calls[0][0]).toBe('https://muster.example/api/auth/token');
 get.mockResolvedValue(JSON.stringify({origin:'https://muster.example',token:'tok'}));
 (global.fetch as jest.Mock).mockResolvedValueOnce(json({ok:true,value:{chats:[{id:'a',title:'Mira',assistant:true},{id:'c',title:'Chat'}]}}));
 expect((await listAssistants()).map(a=>a.id)).toEqual(['a']);
 (global.fetch as jest.Mock).mockResolvedValueOnce(json({ok:true,value:{user:{id:'u'}}}));
 expect(await restore()).toBe(true);
 (global.fetch as jest.Mock).mockRejectedValueOnce(Error('offline'));
 expect(await restore()).toBe(true);
 expect(del).not.toHaveBeenCalled();
 (global.fetch as jest.Mock).mockResolvedValueOnce(json({ok:true}));
 await signOut();expect(del).toHaveBeenCalledTimes(1);
});
test('hosted assistant RPCs use the authenticated command payloads',async()=>{
 get.mockResolvedValue(JSON.stringify({origin:'https://muster.example',token:'tok'}));
 (global.fetch as jest.Mock).mockResolvedValue({ok:true,status:200,json:async()=>({ok:true,value:{id:'a'}})});
 await readAssistant('a');await sendAssistant('a','hello');await createAssistant('Mira');
 const calls=(global.fetch as jest.Mock).mock.calls.filter(c=>c[0].endsWith('/rpc'));
 expect(calls.map(c=>JSON.parse(c[1].body).command)).toEqual(['chat.timeline','chat.send','chat.create']);
 expect(calls.every(c=>c[1].headers.authorization==='Bearer tok')).toBe(true);
});
// Spec: MUS-SPEC-23-1024C (docs/spec/clauses/23-mobile.md#mus-spec-23-1024c)
test('hosted assistant refresh checks the revision before downloading an unchanged timeline',async()=>{
 get.mockResolvedValue(JSON.stringify({origin:'https://muster.example',token:'tok'}));
 (global.fetch as jest.Mock).mockResolvedValue({ok:true,status:200,json:async()=>({ok:true,value:{revision:4}})});
 expect(await readAssistant('a',4)).toBeNull();
 expect((global.fetch as jest.Mock).mock.calls).toHaveLength(1);
});
// Spec: MUS-SPEC-23-1034B (docs/spec/clauses/23-mobile.md#mus-spec-23-1034b)
test('hosted refresh only falls back for an unsupported revision endpoint and surfaces auth failures',async()=>{
 get.mockResolvedValue(JSON.stringify({origin:'https://muster.example',token:'tok'}));
 (global.fetch as jest.Mock).mockResolvedValueOnce({ok:false,status:403,json:async()=>({ok:false,error:'forbidden'})});
 await expect(readAssistant('a',4)).rejects.toMatchObject({status:403,code:'auth'});
 expect((global.fetch as jest.Mock).mock.calls).toHaveLength(1);
});

test('a slow hosted timeline cannot return private messages after sign out',async()=>{
 get.mockResolvedValue(JSON.stringify({origin:'https://muster.example',token:'tok'}));
 let finish!:(value:Response)=>void;
 const held=new Promise<Response>(resolve=>{finish=resolve;});
 (global.fetch as jest.Mock).mockReturnValueOnce(held).mockResolvedValueOnce(json({ok:true}));
 const reading=readAssistant('a');
 await Promise.resolve();await Promise.resolve();
 await signOut();
 finish(json({ok:true,value:{revision:3,items:[{id:'a1',kind:'assistant',text:'previous account'}]}}));
 await expect(reading).rejects.toMatchObject({code:'auth'});
});

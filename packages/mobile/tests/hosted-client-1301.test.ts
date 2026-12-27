jest.mock('expo-secure-store',()=>({getItemAsync:jest.fn(),setItemAsync:jest.fn(),deleteItemAsync:jest.fn()}));
import * as SecureStore from 'expo-secure-store';
import {workspaceAgents,workspaceTickets} from '../src/hostedClient';
const get=SecureStore.getItemAsync as jest.Mock, del=SecureStore.deleteItemAsync as jest.Mock;
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
beforeEach(()=>{get.mockReset().mockResolvedValue(JSON.stringify({origin:'https://muster.example',token:'tok'}));del.mockReset().mockResolvedValue(undefined);global.fetch=jest.fn();});

// Spec: MUS-SPEC-23-1301H (docs/spec/clauses/23-mobile.md#mus-spec-23-1301h)
test('the phone reads a ticket’s acceptance text, holder kind and dependencies from the task list, bounded and only when sent',async()=>{
 const tasks={items:[
  {id:'t1',seq:1,title:'50 chairs, 46 received',state:'todo',revision:1,updatedAt:'x',acceptance:'Compare the delivery note and the invoice.'+'x'.repeat(5000),owner:{kind:'agent',id:'svc'},dependencies:['t2','../bad','t3']},
  {id:'t2',title:'Plain',state:'todo',revision:1,updatedAt:'x',acceptance:'   ',owner:{kind:'robot',id:'z'},dependencies:[]},
 ]};
 (global.fetch as jest.Mock).mockImplementation(async(_u:string,init:any)=>{const b=JSON.parse(init.body);return json({ok:true,value:b.command==='project.tasks.list'?tasks:null});});
 const rows=await workspaceTickets('p1','Demo');
 expect(rows[0]!.acceptance!.length).toBe(1500);
 expect(rows[0]).toMatchObject({owner:'agent',dependencies:['t2','t3']});
 expect(rows[1]).not.toHaveProperty('acceptance');
 expect(rows[1]).not.toHaveProperty('owner');
 expect(rows[1]).not.toHaveProperty('dependencies');
});

// Spec: MUS-SPEC-23-1301I (docs/spec/clauses/23-mobile.md#mus-spec-23-1301i)
test('always-on agents are read with server.agents.status, malformed rows are dropped, and a server that cannot answer gives null instead of an error',async()=>{
 const good={workerId:'w1',name:'Mira',state:'working',doingNow:{taskId:'t4',title:'Reconcile'},nextWake:{at:'2026-12-20T10:20:00Z',reason:'schedule'},cost:{todayMicro:420000,totalMicro:9,dailyCapMicro:2000000,wakesToday:1,dailyWakeCap:null}};
 const sent:string[]=[];
 (global.fetch as jest.Mock).mockImplementation(async(_u:string,init:any)=>{const b=JSON.parse(init.body);sent.push(b.command+':'+JSON.stringify(b.input));
  return json({ok:true,value:{agents:[good,{workerId:'w2',name:'Bad',state:'exploding'},{name:'no id',state:'sleeping'},{workerId:'w3',name:'Night',state:'sleeping',doingNow:null,nextWake:{at:'x',reason:'whenever'},cost:{todayMicro:'abc',dailyCapMicro:null}}]}});});
 const agents=(await workspaceAgents('p1'))!;
 expect(sent).toEqual(['server.agents.status:{"projectId":"p1"}']);
 expect(agents.map(a=>a.id)).toEqual(['w1','w3']);
 expect(agents[0]).toEqual({id:'w1',name:'Mira',state:'working',doingNow:{taskId:'t4',title:'Reconcile'},nextWake:{at:'2026-12-20T10:20:00Z',reason:'schedule'},costTodayMicro:420000,dailyCapMicro:2000000});
 expect(agents[1]).toMatchObject({nextWake:null,doingNow:null,costTodayMicro:0,dailyCapMicro:null});
 // PostgreSQL storage is not in use (409), no access (403), an older server (unknown command) and a bad reply are all "no agents to show".
 for(const reply of [json({ok:false,error:'x',code:'unsupported'},409),json({ok:false,error:'x',code:'forbidden'},403),json({ok:false,error:'x',code:'unknown-command'},400),json({ok:true,value:{}})]){
  (global.fetch as jest.Mock).mockImplementation(async()=>reply.clone());
  expect(await workspaceAgents('p1')).toBeNull();
 }
 expect(del).not.toHaveBeenCalled();
 // A signed-out session (401) is still an error, so the screen can send the person to sign in.
 (global.fetch as jest.Mock).mockImplementation(async()=>json({ok:false,error:'no'},401));
 await expect(workspaceAgents('p1')).rejects.toMatchObject({code:'auth',status:401});
 await expect(workspaceAgents('../x')).rejects.toThrow('Invalid workspace.');
});

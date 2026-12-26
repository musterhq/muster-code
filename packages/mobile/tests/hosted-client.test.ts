jest.mock('expo-secure-store',()=>({getItemAsync:jest.fn(),setItemAsync:jest.fn(),deleteItemAsync:jest.fn()}));
import * as SecureStore from 'expo-secure-store';
import {teamPolicy,workspaceRole,workspaces,workspaceTickets,workspaceReview,decideWorkspaceReview,createWorkspaceRequest,workspaceFiles,hostedFileLink,createAssistant,hostedModels,listAssistants,readAssistant,reviewHostedPull,restore,selectHostedModel,sendAssistant,signIn,signOut} from '../src/hostedClient';
import {publicPull} from '../src/publicPull';
const get=SecureStore.getItemAsync as jest.Mock, set=SecureStore.setItemAsync as jest.Mock, del=SecureStore.deleteItemAsync as jest.Mock;
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
beforeEach(()=>{get.mockReset().mockResolvedValue(null);set.mockReset().mockResolvedValue(undefined);del.mockReset().mockResolvedValue(undefined);global.fetch=jest.fn();});

// Spec: MUS-SPEC-23-1024A (docs/spec/clauses/23-mobile.md#mus-spec-23-1024a)
test('a hosted assistant session survives reopen and clears credentials on sign out',async()=>{
 (global.fetch as jest.Mock).mockResolvedValueOnce(json({ok:true,token:'tok'}));
 await signIn('https://muster.example/','dhairya','secret');
 expect((global.fetch as jest.Mock).mock.calls[0][0]).toBe('https://muster.example/api/auth/token');
 get.mockResolvedValue(JSON.stringify({origin:'https://muster.example',token:'tok'}));
 (global.fetch as jest.Mock).mockResolvedValueOnce(json({ok:true,value:{assistants:[{id:'a',title:'Mira',status:'running',updatedAt:'now'}]}}));
 expect((await listAssistants()).map(a=>a.id)).toEqual(['a']);
 (global.fetch as jest.Mock).mockResolvedValueOnce(json({ok:true,value:{user:{id:'u'}}}));
 expect(await restore()).toBe(true);
 (global.fetch as jest.Mock).mockRejectedValueOnce(Error('offline'));
 expect(await restore()).toBe(true);
 expect(del).not.toHaveBeenCalled();
 (global.fetch as jest.Mock).mockResolvedValueOnce(json({ok:true}));
 await signOut();expect(del).toHaveBeenCalledTimes(1);
});
// Spec: MUS-SPEC-23-1046B (docs/spec/clauses/23-mobile.md#mus-spec-23-1046b)
test('hosted assistant listing falls back only when an older server rejects the listing command',async()=>{
 get.mockResolvedValue(JSON.stringify({origin:'https://muster.example',token:'tok'}));
 (global.fetch as jest.Mock)
   .mockResolvedValueOnce({ok:false,status:400,json:async()=>({ok:false,code:'unknown-command',error:'Unknown command'})})
   .mockResolvedValueOnce(json({ok:true,value:{chats:[{id:'a',title:'Mira',assistant:true},{id:'c',title:'Chat'}]}}));
 expect((await listAssistants()).map(item=>item.id)).toEqual(['a']);
 expect((global.fetch as jest.Mock).mock.calls.map(call=>JSON.parse(call[1].body).command)).toEqual(['server.assistants.list','app.snapshot']);
});
test('hosted assistant RPCs use the authenticated command payloads',async()=>{
 get.mockResolvedValue(JSON.stringify({origin:'https://muster.example',token:'tok'}));
 (global.fetch as jest.Mock).mockResolvedValue({ok:true,status:200,json:async()=>({ok:true,value:{id:'a'}})});
 await readAssistant('a');await sendAssistant('a','hello');await createAssistant('Mira');
 const calls=(global.fetch as jest.Mock).mock.calls.filter(c=>c[0].endsWith('/rpc'));
 expect(calls.map(c=>JSON.parse(c[1].body).command)).toEqual(['chat.timeline','chat.send','chat.create']);
 expect(calls.every(c=>c[1].headers.authorization==='Bearer tok')).toBe(true);
});

// Spec: MUS-SPEC-23-1048C (docs/spec/clauses/23-mobile.md#mus-spec-23-1048c)
test('hosted model selection lists only available models and updates the selected assistant',async()=>{
 get.mockResolvedValue(JSON.stringify({origin:'https://muster.example',token:'tok'}));
 (global.fetch as jest.Mock)
   .mockResolvedValueOnce(json({ok:true,value:[{id:'openai',name:'OpenAI',available:true,models:[{id:'gpt-5',name:'GPT-5',images:true},{id:'hidden',name:'Hidden',hiddenByDefault:true}]},{id:'offline',name:'Offline',available:false,models:[{id:'x',name:'X'}]}]}))
   .mockResolvedValueOnce(json({ok:true,value:{id:'a',title:'Mira',assistant:true,providerId:'openai',model:'gpt-5'}}));
 expect(await hostedModels()).toEqual([{id:'openai',name:'OpenAI',models:[{id:'gpt-5',name:'GPT-5',images:true}]}]);
 expect(await selectHostedModel('a','openai','gpt-5')).toMatchObject({id:'a',providerId:'openai',model:'gpt-5'});
 expect((global.fetch as jest.Mock).mock.calls.map(c=>JSON.parse(c[1].body).command)).toEqual(['providers.list','chat.selectProvider']);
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

// Spec: MUS-SPEC-23-1043C (docs/spec/clauses/23-mobile.md#mus-spec-23-1043c)
test('hosted pull review uses only the assistant bound folder and authenticated GitHub runtime',async()=>{
 get.mockResolvedValue(JSON.stringify({origin:'https://muster.example',token:'tok'}));
 (global.fetch as jest.Mock)
   .mockResolvedValueOnce(json({ok:true,value:{chats:[{id:'a',title:'Mira',assistant:true,folderId:'f'}],folders:[{id:'f',path:'/workspace',name:'Workspace'}]}}))
   .mockResolvedValueOnce(json({ok:true,value:{nameWithOwner:'musterhq/muster-code'}}))
   .mockResolvedValueOnce(json({ok:true,value:{number:7,title:'Improve review',body:'body',state:'open',draft:false,author:'Dkm0315',headRef:'feature/review',baseRef:'main',additions:12,deletions:3,changedFiles:2}}))
   .mockResolvedValueOnce(json({ok:true,value:{items:[{name:'verify',status:'completed',conclusion:'success'}]}}))
   .mockResolvedValueOnce(json({ok:true,value:{items:[{path:'src/a.ts',additions:10,deletions:2}],truncated:false}}));
 const review=await reviewHostedPull('a','musterhq/muster-code',7);
 expect(review).toMatchObject({number:7,title:'Improve review',state:'open',changedFiles:2,checks:[{name:'verify',conclusion:'success'}],files:[{path:'src/a.ts',additions:10,deletions:2}]});
 const calls=(global.fetch as jest.Mock).mock.calls.filter(c=>c[0].endsWith('/rpc')).map(c=>JSON.parse(c[1].body));
 expect(calls.map(c=>c.command)).toEqual(['app.snapshot','github.repo','github.pr.get','github.pr.checks','github.pr.files']);
 expect(calls.slice(1).every(c=>c.input.folderId==='f')).toBe(true);
});

test('hosted pull review refuses an assistant without a visible bound folder',async()=>{
 get.mockResolvedValue(JSON.stringify({origin:'https://muster.example',token:'tok'}));
 (global.fetch as jest.Mock).mockResolvedValueOnce(json({ok:true,value:{chats:[{id:'a',title:'Mira',assistant:true}]},folders:[]}));
 await expect(reviewHostedPull('a','musterhq/muster-code',7)).rejects.toThrow(/no bound folder/i);
 expect((global.fetch as jest.Mock).mock.calls).toHaveLength(1);
});

test('a public PR opened from a folderless assistant sends no account or conversation credentials', async()=>{
 (global.fetch as jest.Mock)
  .mockResolvedValueOnce(json({number:1033,title:'Hosted assistants',user:{login:'dev'},head:{ref:'work',sha:'a'.repeat(40)},base:{ref:'main'},changed_files:1,additions:5,deletions:2,state:'open'}))
  .mockResolvedValueOnce(json([{filename:'app.ts',additions:5,deletions:2}]))
  .mockResolvedValueOnce(json({check_runs:[{name:'build',status:'completed',conclusion:'success'}]}));
 const result=await publicPull('musterhq/muster-code',1033);
 expect(result.files?.[0]?.path).toBe('app.ts');
 expect(result.checks?.[0]?.name).toBe('build');
 for(const [url,options] of (global.fetch as jest.Mock).mock.calls){
   expect(url.startsWith('https://api.github.com/repos/musterhq/muster-code/')).toBe(true);
   expect(options.credentials).toBe('omit');
   expect(options.headers.authorization).toBeUndefined();
 }
 await expect(publicPull('../private',4)).rejects.toThrow();
});

// Spec: MUS-SPEC-23-1078D (docs/spec/clauses/23-mobile.md#mus-spec-23-1078d)
test('team workspace calls use the existing server commands only',async()=>{
 get.mockResolvedValue(JSON.stringify({origin:'https://muster.example',token:'tok'}));
 const stage={taskId:'t1',stage:0,stages:1,round:0,status:'awaiting',kind:'review',approver:{kind:'user'},approverName:'You',history:[],feedback:null,updatedAt:'u1',reviewChatId:null};
 const answers:Record<string,unknown>={
  'server.me':{user:{id:'u',role:'member'}},
  'server.projects.mine':[{id:'p1',name:'Finance',role:'editor',canManage:false,members:[],invites:[]}],
  'paperclip.snapshot':{inbox:[{kind:'review',projectId:'p1'}]},
  'project.tasks.list':{items:[{id:'t1',title:'Invoice',state:'review',revision:4,updatedAt:'x',owner:{kind:'agent',id:'a'}}],truncated:false},
  'project.gov.task':{stage},'project.gov.summary':{items:[{kind:'review',taskId:'t1'}],hidden:[],held:[]},
  'paperclip.task':{receipts:[{files:[{path:'a.txt',status:'added'}],tests:2}],task:{}},
  'project.tasks.decide':{},'project.tasks.create':{id:'t9',revision:1},'project.tasks.start':{chatId:'c',runId:'r'},
  'server.teamPolicy.get':{personalAgents:true,showModelControls:false,canManage:false},
 };
 const seen:Array<{command:string;input:any}>=[];
 (global.fetch as jest.Mock).mockImplementation(async(_u:string,init:any)=>{const b=JSON.parse(init.body);seen.push(b);return json({ok:true,value:answers[b.command]});});
 expect(await workspaces()).toEqual([{id:'p1',name:'Finance',role:'editor',waiting:1}]);
 expect((await workspaceTickets('p1'))[0]).toMatchObject({id:'t1',state:'review',revision:4});
 const shown=await workspaceReview('p1','t1');
 expect(shown.review).toMatchObject({stage:1,stages:1,approver:'You'});
 expect(shown.evidence.files).toEqual([{path:'a.txt',status:'added'}]);
 await decideWorkspaceReview('p1','t1',{decision:'approve',note:'',freshness:shown.review!.freshness});
 // A changed review is refused before anything is written.
 answers['project.gov.task']={stage:{...stage,updatedAt:'u2'}};
 await expect(decideWorkspaceReview('p1','t1',{decision:'approve',note:'',freshness:shown.review!.freshness})).rejects.toMatchObject({code:'stale'});
 await createWorkspaceRequest('p1','Do the thing');
 const meBefore = answers['server.me'];
 for (const invalid of [{}, {user:{id:'u',role:'unrecognized'}}, {user:{role:'owner'}}, {user:{id:'u',role:'member',status:'revoked'}}]) {
  answers['server.me']=invalid;
  expect(await workspaceRole('p1')).toBeNull();
 }
 answers['server.me']=meBefore;
 // A role revoked or downgraded since the screen loaded stops the write before it is sent.
 answers['server.projects.mine']=[{id:'p1',name:'Finance',role:'viewer'}];
 const before=seen.length;
 await expect(createWorkspaceRequest('p1','Again')).rejects.toMatchObject({code:'auth'});
 await expect(decideWorkspaceReview('p1','t1',{decision:'approve',note:'',freshness:shown.review!.freshness})).rejects.toMatchObject({code:'auth'});
 answers['server.projects.mine']=[];
 expect(await workspaceRole('p1')).toBeNull();
 expect(seen.slice(before).some(c=>c.command==='project.tasks.create'||c.command==='project.tasks.decide')).toBe(false);
 expect(await teamPolicy()).toEqual({personalAgents:true,showModelControls:false,canManage:false});
 answers['server.teamPolicy.get']={personalAgents:true};
 expect(await teamPolicy()).toBeNull();
 const allowed=new Set(['server.me','server.projects.mine','server.teamPolicy.get','paperclip.snapshot','project.tasks.list','project.gov.task','project.gov.summary','project.team.settings','paperclip.task','project.tasks.decide','project.work','project.tasks.create','project.tasks.start']);
 expect(seen.every(c=>allowed.has(c.command))).toBe(true);
 expect(seen.filter(c=>c.command==='project.tasks.decide')).toHaveLength(1);
 expect(JSON.stringify(seen)).not.toMatch(/expectedReview|pair|password/);
});

// Spec: MUS-SPEC-23-1230A (docs/spec/clauses/23-mobile.md#mus-spec-23-1230a)
test('reviewing a shared-server (PostgreSQL) ticket shows its current evidence and decides for the exact revision that was shown',async()=>{
 get.mockResolvedValue(JSON.stringify({origin:'https://muster.example',token:'tok'}));
 const stage={taskId:'t1',stage:0,stages:1,round:1,status:'awaiting',kind:'review',approver:{kind:'user'},approverName:'You',history:[{decision:'changes_requested',by:'Rev',note:'List the items',round:1}],feedback:null,updatedAt:'u1',reviewChatId:null,reviewedRevision:7};
 const answers:Record<string,unknown>={
  'server.me':{user:{id:'u',role:'member'}},
  'server.projects.mine':[{id:'p1',name:'Finance',role:'editor',canManage:false,members:[],invites:[]}],
  'project.gov.task':{stage},
  'paperclip.task':{task:{id:'t1',projectId:'p1'},receipts:[],evidence:{revision:7,entries:['Compared 50 ordered with 46 received: 4 outstanding.',42,'x'.repeat(500)]}},
  'project.tasks.decide':{status:'approved'},
 };
 const seen:Array<{command:string;input:any}>=[];
 (global.fetch as jest.Mock).mockImplementation(async(_u:string,init:any)=>{const b=JSON.parse(init.body);seen.push(b);return json({ok:true,value:answers[b.command]});});
 const shown=await workspaceReview('p1','t1');
 expect(seen.find(c=>c.command==='paperclip.task')!.input).toEqual({id:'t1',projectId:'p1'});
 expect(shown.evidence.summary[0]).toBe('Compared 50 ordered with 46 received: 4 outstanding.');
 expect(shown.evidence.summary).toHaveLength(2);
 expect(shown.evidence.summary[1]!.length).toBeLessThanOrEqual(200);
 await decideWorkspaceReview('p1','t1',{decision:'request_changes',note:' Name the four. ',freshness:shown.review!.freshness});
 expect(seen.find(c=>c.command==='project.tasks.decide')!.input).toEqual({projectId:'p1',id:'t1',decision:'request_changes',note:'Name the four.',revision:7});
 // The ticket moved on after the person looked: nothing is sent.
 answers['project.gov.task']={stage:{...stage,updatedAt:'u2',reviewedRevision:8}};
 await expect(decideWorkspaceReview('p1','t1',{decision:'approve',note:'',freshness:shown.review!.freshness})).rejects.toMatchObject({code:'stale'});
 expect(seen.filter(c=>c.command==='project.tasks.decide')).toHaveLength(1);
 // The desktop-runtime shape (no reviewedRevision) is sent as before.
 answers['project.gov.task']={stage:{...stage,reviewedRevision:undefined}};
 const old=await workspaceReview('p1','t1');
 await decideWorkspaceReview('p1','t1',{decision:'approve',note:'',freshness:old.review!.freshness});
 expect(seen.filter(c=>c.command==='project.tasks.decide').at(-1)!.input).toEqual({projectId:'p1',id:'t1',decision:'approve',note:''});
});

// Spec: MUS-SPEC-23-1078F (docs/spec/clauses/23-mobile.md#mus-spec-23-1078f)
test('the workspace list makes a constant number of calls for any number of projects',async()=>{
 get.mockResolvedValue(JSON.stringify({origin:'https://muster.example',token:'tok'}));
 const many=Array.from({length:40},(_,i)=>({id:'p'+i,name:'Project '+i,role:i%2?'viewer':'editor'}));
 const seen:string[]=[];
 (global.fetch as jest.Mock).mockImplementation(async(_u:string,init:any)=>{
  const b=JSON.parse(init.body);seen.push(b.command);
  const value={'server.me':{user:{id:'u',role:'member'}},'server.projects.mine':many,'paperclip.snapshot':{inbox:[{kind:'review',projectId:'p2'},{kind:'approval',projectId:'p2'},{kind:'mail',projectId:'p2'},{kind:'review',projectId:'p4'}]}}[b.command as string];
  return json({ok:true,value});
 });
 const list=await workspaces();
 expect(list).toHaveLength(40);
 expect(seen.sort()).toEqual(['paperclip.snapshot','server.me','server.projects.mine']);
 expect(list.find(w=>w.id==='p2')).toMatchObject({waiting:2,role:'editor'});
 expect(list.find(w=>w.id==='p1')).toMatchObject({waiting:0,role:'viewer'});
});

// Spec: MUS-SPEC-23-1228A (docs/spec/clauses/23-mobile.md#mus-spec-23-1228a)
test('a workspace ticket keeps the server id and carries the same human key as the desktop and the CLI',async()=>{
 get.mockResolvedValue(JSON.stringify({origin:'https://muster.example',token:'tok'}));
 const uuid='3f0c2a52-8c1e-4a5e-9d8c-0f4f4f2d9a11';
 let settings:unknown={keyPrefix:null};
 const tasks={items:[{id:uuid,seq:3,title:'Resolve a supplier invoice',state:'review',revision:4,updatedAt:'x'},{id:'t2',title:'No number yet',state:'todo',revision:1,updatedAt:'x'}],truncated:false};
 const seen:string[]=[];
 (global.fetch as jest.Mock).mockImplementation(async(_u:string,init:any)=>{const b=JSON.parse(init.body);seen.push(b.command);
  if(b.command==='project.team.settings'){if(settings==='denied')return json({ok:false,error:'no',code:'forbidden'},403);return json({ok:true,value:settings});}
  return json({ok:true,value:b.command==='project.tasks.list'?tasks:null});});
 const rows=await workspaceTickets('p1','Finance');
 expect(rows[0]).toMatchObject({id:uuid,key:'FIN-3'});
 expect(rows[1].key).toBeUndefined();
 expect(rows[1].id).toBe('t2');
 settings={keyPrefix:'AP'};
 expect((await workspaceTickets('p1','Finance'))[0].key).toBe('AP-3');
 settings='denied';
 const without=await workspaceTickets('p1','Accounts Payable');
 expect(without[0]).toMatchObject({id:uuid,key:'AP-3'});
 settings={keyPrefix:null};
 expect((await workspaceTickets('p1'))[0].key).toBeUndefined();
 expect(seen.every(c=>['project.tasks.list','project.gov.summary','project.team.settings'].includes(c))).toBe(true);
});

const FILE='0b6f0c1e-3c1f-4c55-9d52-1a2b3c4d5e6f', SHA='a'.repeat(64);
// Spec: MUS-SPEC-23-1275D (docs/spec/clauses/23-mobile.md#mus-spec-23-1275d)
test('the phone reads a ticket\'s files from the existing outputs list, drops malformed rows, and builds a download link only on the signed-in server',async()=>{
 get.mockResolvedValue(JSON.stringify({origin:'https://muster.example/',token:'tok'}));
 const seen:Array<{command:string;input:any}>=[];
 const link='ol_'+'A'.repeat(43);
 (global.fetch as jest.Mock).mockImplementation(async(_u:string,init:any)=>{
  const b=JSON.parse(init.body);seen.push(b);
  if(b.command==='paperclip.list')return json({ok:true,value:{rows:[
   {projectId:'p1',taskId:'t1',files:[{id:FILE,name:'a.csv',size:12,sha256:SHA,state:'stored'},{id:'not-a-uuid',name:'x',size:1,sha256:SHA,state:'stored'},{id:FILE,name:'bad.csv',size:1,sha256:'zz',state:'stored'},{id:FILE,name:'odd.csv',size:1,sha256:SHA,state:'weird'}]},
   {projectId:'p1',taskId:'t2',files:[{id:FILE,name:'other-ticket.csv',size:1,sha256:SHA,state:'stored'}]},
   {projectId:'p2',taskId:'t1',files:[{id:FILE,name:'other-project.csv',size:1,sha256:SHA,state:'stored'}]},
  ]}});
  if(b.command==='server.output.link')return json({ok:true,value:{path:b.input.id===FILE?`/api/outputs/${FILE}?link=${link}`:'https://evil.example/x'}});
  return json({ok:true,value:{}});
 });
 expect(await workspaceFiles('p1','t1')).toEqual([{id:FILE,name:'a.csv',size:12,sha256:SHA,state:'stored'}]);
 expect(seen.map(c=>c.command)).toEqual(['paperclip.list']);
 await expect(workspaceFiles('p1/../x','t1')).rejects.toThrow('Invalid workspace.');
 expect(await hostedFileLink(FILE)).toBe(`https://muster.example/api/outputs/${FILE}?link=${link}`);
 await expect(hostedFileLink('../etc')).rejects.toThrow('Invalid file.');
 (global.fetch as jest.Mock).mockImplementationOnce(async()=>json({ok:true,value:{path:'https://evil.example/x'}}));
 await expect(hostedFileLink(FILE)).rejects.toThrow(/valid download link/);
});

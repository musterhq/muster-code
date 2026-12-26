/**
 * Item 4 (handoff 1222): each named agent has its own browser profile. Two agents never share a session (cookies, localStorage, cache),
 * an agent cannot be pointed at another agent's tab, and removing an agent erases only its own profile.
 * Local fakes: sessions are doubles keyed by partition; this does not exercise a real Chromium cookie jar.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import os from 'node:os';
import path from 'node:path';
import {BrowserWorkspaceController,browserPartition} from '../src/main/browser-workspace.ts';
import {BrowserSessionVault} from '../src/main/browser-session-vault.ts';
import {agentBrowserOwner,browserScopeProfile} from '../src/shared/browser-protocol.ts';

class Contents extends EventEmitter {
  url='about:blank';title='';destroyed=false;
  navigationHistory={canGoBack:()=>false,canGoForward:()=>false};
  loadURL(url:string){this.url=url;this.title=new URL(url).host;this.emit('did-start-navigation',{},url,false,true);return Promise.resolve();}
  isDestroyed(){return this.destroyed;} getTitle(){return this.title;} getZoomFactor(){return 1;} isLoading(){return false;}
  setAudioMuted(){} setWindowOpenHandler(){} setBackgroundThrottling(){} sendInputEvent(){}
  close(){this.destroyed=true;this.emit('destroyed');}
}
class View {bounds?:unknown;webContents=new Contents();setVisible(){} setBackgroundColor(){} setBounds(b:unknown){this.bounds=b;}}
class Session extends EventEmitter {
  cleared:string[]=[];
  setPermissionRequestHandler(){} setPermissionCheckHandler(){} setDevicePermissionHandler(){} setDisplayMediaRequestHandler(){}
  async clearStorageData(){this.cleared.push('storage');} async clearCache(){this.cleared.push('cache');} async clearAuthCache(){this.cleared.push('auth');}
}
function workspace() {
  const sessions=new Map<string,Session>(),viewSession=new Map<View,Session>(),views:View[]=[],forgotten:string[]=[];
  const window=Object.assign(new EventEmitter(),{webContents:Object.assign(new EventEmitter(),{getZoomFactor:()=>1,isDestroyed:()=>false}),isDestroyed:()=>false,isVisible:()=>true,isMinimized:()=>false,getContentSize:()=>[1400,900],
    contentView:{addChildView(){},removeChildView(){}}});
  const vault=new BrowserSessionVault(path.join(os.tmpdir(),`muster-vault-${process.pid}-${Math.random().toString(36).slice(2)}.json`),()=>undefined);
  const real=vault.forgetProfile.bind(vault);vault.forgetProfile=(id:string)=>{forgotten.push(id);real(id);};
  const controller=new BrowserWorkspaceController(window as never,()=>{},{
    createView:options=>{const view=new View();viewSession.set(view,(options.webPreferences as unknown as {session:Session}).session);views.push(view);return view as never;},
    getSession:partition=>{if(!sessions.has(partition))sessions.set(partition,new Session());return sessions.get(partition) as never;},
  },{freezeHidden:false,sweepIntervalMs:3_600_000,vault:vault as never});
  return {controller,sessions,viewSession,views,forgotten};
}
const agentChat=(id:string)=>({id,assistant:true,projectId:'p1',folderId:'f1'});

// Spec: MUS-SPEC-14-1228E (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1228e)
test('two agents get different profiles and sessions, never the shared project or personal one',()=>{
  const {controller,viewSession,views,sessions}=workspace();
  const a=browserScopeProfile(agentChat('chatA')),b=browserScopeProfile(agentChat('chatB')),project=browserScopeProfile({id:'chatC',projectId:'p1'});
  assert.deepEqual([a,b],['assistant-chatA','assistant-chatB']);
  assert.notEqual(browserPartition(a),browserPartition(b));
  assert.notEqual(a,project);
  controller.agentOpen(agentBrowserOwner('chatA'),a,'https://mail.example.test/');
  controller.agentOpen(agentBrowserOwner('chatB'),b,'https://mail.example.test/');
  controller.agentOpen(agentBrowserOwner('chatC'),project,'https://mail.example.test/');
  assert.equal(views.length,3);
  const used=views.map(v=>viewSession.get(v)!);
  assert.equal(new Set(used).size,3,'three different cookie jars for the same site');
  assert.deepEqual([...sessions.keys()].sort(),[browserPartition(a),browserPartition(b),browserPartition(project)].sort());
  // One agent's tab can never be re-pointed at another agent's profile, in either direction.
  assert.throws(()=>controller.agentOpen(agentBrowserOwner('chatA'),b,'https://x.example.test/'),/different profile/);
  // A name collision cannot merge two private identities: an unsafe id is refused rather than sanitised.
  assert.throws(()=>browserScopeProfile({id:'chat/A',assistant:true}),/Invalid private agent profile/);
  assert.throws(()=>browserScopeProfile({id:'chat A',assistant:true}),/Invalid private agent profile/);
  controller.dispose();
});

// Spec: MUS-SPEC-14-1228F (docs/spec/clauses/14-agents-skills-plugins-and-automations.md#mus-spec-14-1228f)
test('removing an agent erases only its own profile: its tabs close, its storage, cache and saved sessions go, the other agent keeps everything',async()=>{
  const {controller,sessions,forgotten}=workspace();
  const a=browserScopeProfile(agentChat('chatA')),b=browserScopeProfile(agentChat('chatB'));
  controller.agentOpen(agentBrowserOwner('chatA'),a,'https://mail.example.test/');
  controller.agentOpen(agentBrowserOwner('chatA','research'),a,'https://docs.example.test/');
  controller.agentOpen(agentBrowserOwner('chatB'),b,'https://mail.example.test/');
  await controller.removeProfile(a);
  assert.equal(controller.hasTab(agentBrowserOwner('chatA')),false);
  assert.equal(controller.hasTab(agentBrowserOwner('chatA','research')),false);
  assert.equal(controller.hasTab(agentBrowserOwner('chatB')),true,'the other agent’s tab is untouched');
  assert.deepEqual(sessions.get(browserPartition(a))!.cleared.sort(),['auth','cache','storage']);
  assert.deepEqual(sessions.get(browserPartition(b))!.cleared,[],'the other agent’s cookies are never touched');
  assert.deepEqual(forgotten,[a]);
  assert.deepEqual(controller.profiles().map(p=>p.id).sort(),['assistant-chatB','personal']);
  await assert.rejects(controller.removeProfile('../escape'),/Invalid browser profile/);
  controller.dispose();
});

import {useSyncExternalStore} from 'react';
import {chatSlot,type MenuAction} from '../shared/menu-protocol.ts';
import {invoke} from './bridge';
import {readChatSort} from './chatNavigation';
import {closeNewChat,openNewChat} from './newChatDraft';
import {markUnread} from './chatMenu';
import {toggleTerminal} from './components/ProcessesTab';
import {isSpotlightSearchOpen,openCommandPalette} from './components/SpotlightSearch';
import {focusComposer} from './focus';
import {transitionLayout} from './layoutMotion';
import {hubRoute,restoreHub,type HubRoute} from './hubStore';
import {chatOrder,installNavHistory,type NavHistoryHandle} from './navHistory';
import {installWebHistory,type HistoryWindow} from './webHistory';
import {isWebHost} from './webHost';
import {installSwipeNavigation} from './swipeNavigation';
import {
  activeChat,closeTab,getState,notifyError,notifySuccess,openAppSettings,openAutomationsScreen,openMemoryScreen,openProjectsScreen,openPullsScreen,openIssuesScreen,type SettingsSection,
  selectChat,setNavHidden,setResourcesHidden,subscribeStore,toggleSummary,updateChat,wakeChat,
} from './store';

// --- Back / forward --------------------------------------------------------
// History is over locations, like a browser: a chat, a Settings section, Memory for a folder, a hub page (one ticket, one agent), or a whole screen.
const SCREENS:Record<string,()=>void>={projects:openProjectsScreen,automations:openAutomationsScreen,pulls:()=>openPullsScreen(),issues:()=>openIssuesScreen(),hub:()=>restoreHub({page:'inbox',arg:null,from:null,fromArg:null})};
export function currentLocation():string|null {
  const s=getState();
  if(s.screen==='work')return s.activeChatId?`chat:${s.activeChatId}`:null;
  if(s.screen==='settings')return `settings:${s.settingsSection}`;
  if(s.screen==='memory')return `memory:${s.memoryFolderId??''}`;
  if(s.screen==='hub'){
    const r=hubRoute();
    // The page of a project held here only forwards to the Projects screen; as an entry, Back would bounce off it.
    if(r.page==='project'&&s.snapshot?.projects.some(p=>p.id===r.arg))return null;
    return r.page==='inbox'&&!r.arg?'screen:hub':`hub:${JSON.stringify([r.page,r.arg,r.from,r.fromArg])}`;
  }
  return SCREENS[s.screen]?`screen:${s.screen}`:null;
}
function locationExists(location:string):boolean {
  const [kind,...rest]=location.split(':'),value=rest.join(':');
  if(kind==='chat')return getState().snapshot?.chats.some(chat=>chat.id===value)??false;
  if(kind==='memory')return !value||(getState().snapshot?.folders.some(folder=>folder.id===value)??false);
  return kind==='settings'||kind==='hub'||(kind==='screen'&&value in SCREENS);
}
function restoreLocation(location:string):void {
  const [kind,...rest]=location.split(':'),value=rest.join(':');
  closeNewChat();
  if(kind==='chat')void selectChat(value);
  else if(kind==='settings')openAppSettings(value as SettingsSection);
  else if(kind==='memory')openMemoryScreen(value||undefined);
  else if(kind==='hub'){const [page,arg,from,fromArg]=JSON.parse(value) as [HubRoute['page'],string|null,HubRoute['from'],string|null];restoreHub({page,arg,from,fromArg});}
  else SCREENS[value]?.();
}
let navigation:NavHistoryHandle|null=null,resume=()=>{};
/** Web app: a reload stays on the page it was on. Does nothing in the desktop app. */
export function resumeLocation():void {nav();resume();}
function nav():NavHistoryHandle {
  if(navigation)return navigation;
  const deps={subscribe:subscribeStore,current:currentLocation,exists:locationExists,select:restoreLocation};
  navigation=installNavHistory(deps);
  if(isWebHost()){const web=installWebHistory(window as unknown as HistoryWindow,navigation,deps);resume=web.resume;navigation=web;}
  return navigation;
}
export function goBack():boolean {return nav().goBack();}
export function goForward():boolean {return nav().goForward();}

interface HistoryState {canBack:boolean;canForward:boolean}
let historyState:HistoryState={canBack:false,canForward:false};
function readHistory():HistoryState {
  const {history}=nav();
  if(history.canBack!==historyState.canBack||history.canForward!==historyState.canForward)historyState={canBack:history.canBack,canForward:history.canForward};
  return historyState;
}
export function useNavHistory():HistoryState {
  return useSyncExternalStore(listener=>nav().history.subscribe(listener),readHistory,readHistory);
}

// --- Rename request (menu fallback when no surface claims the event) --------
let renameRequest:string|null=null;
const renameListeners=new Set<()=>void>();
export function requestRename(id:string|null):void {
  if(renameRequest===id)return;
  renameRequest=id;
  for(const listener of renameListeners)listener();
}
export function useRenameRequest():string|null {
  return useSyncExternalStore(listener=>{renameListeners.add(listener);return()=>{renameListeners.delete(listener);};},()=>renameRequest,()=>renameRequest);
}

// --- Actions ---------------------------------------------------------------
function announce(name:string,detail:Record<string,unknown>={}):boolean {
  return window.dispatchEvent(new CustomEvent(name,{detail,cancelable:true}));
}
async function copyLink(id:string):Promise<void> {
  try {await invoke('clipboard.write',{text:`muster://chat/${encodeURIComponent(id)}`});notifySuccess('Local chat link copied');}
  catch(error){notifyError(error);}
}

/** Every native menu intent lands here; each maps onto an existing store action. */
export function runMenuAction(action:MenuAction):void {
  const state=getState();
  const chat=activeChat();
  const slot=chatSlot(action);
  if(slot){
    // The Spotlight palette handles Cmd+1-9 itself for its own filtered list while open;
    // let it win instead of also switching the active chat globally.
    if(isSpotlightSearchOpen())return;
    if(!state.snapshot)return;
    const target=chatOrder(state.snapshot,readChatSort(localStorage))[slot-1];
    if(target)closeNewChat();
    if(target&&target.id!==state.activeChatId)void selectChat(target.id).then(()=>focusComposer());
    return;
  }
  switch(action){
    case 'new-chat':openNewChat();return;
    case 'settings':openAppSettings();return;
    case 'toggle-sidebar':transitionLayout(()=>setNavHidden(!getState().navHidden));return;
    case 'toggle-resources':transitionLayout(()=>setResourcesHidden(!getState().resourcesHidden));return;
    case 'toggle-summary':toggleSummary();return;
    case 'search-chats':setNavHidden(false);announce('muster:search-chats');return;
    case 'command-palette':openCommandPalette();return;
    case 'focus-composer':if(state.screen==='work')focusComposer();return;
    case 'find-in-chat':announce('muster:find-in-chat',{chatId:chat?.id??null});return;
    case 'close-tab':{
      const tabOpen=state.screen==='work'&&!state.resourcesHidden&&state.rightPaneMode==='resources'&&state.activeTabId!==null&&state.tabs.some(tab=>tab.id===state.activeTabId);
      if(tabOpen)closeTab(state.activeTabId!);else window.musterMenu?.closeWindow();
      return;
    }
    case 'back':goBack();return;
    case 'forward':goForward();return;
    case 'open-terminal':if(chat)toggleTerminal(chat.id,chat.title);return;
    case 'rename-chat':if(chat&&announce('muster:rename-chat',{chatId:chat.id}))requestRename(chat.id);return;
    case 'mark-unread':if(chat)void markUnread(chat,true);return;
    case 'pin-chat':if(chat)void updateChat(chat.id,{pinned:!chat.pinned});return;
    // CHAT-15: a snoozed chat wakes; any other opens the snooze sheet (presets and a custom date and time).
    case 'snooze-chat':if(chat){if(chat.snoozedUntil||chat.snoozeUntilActivity)void wakeChat(chat.id);else announce('muster:snooze-chat',{chatId:chat.id});}return;
    case 'archive-chat':if(chat)void updateChat(chat.id,{archived:!chat.archived});return;
    case 'copy-link':if(chat)void copyLink(chat.id);return;
    case 'next-chat': case 'prev-chat': window.dispatchEvent(new Event(`muster:${action}`));return;
  }
}

/** Subscribe the renderer to the native menu; a no-op outside Electron (tests, shell-only mode). */
export function installMenuActions():()=>void {
  nav();
  const unswipe=installSwipeNavigation(direction=>{if(direction==='back')goBack();else goForward();});
  const unmenu=window.musterMenu?.onAction(runMenuAction)??(()=>{});
  return ()=>{unswipe();unmenu();};
}

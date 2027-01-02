import { frontendScheme, wireFrontend, openCustomFrontend } from './frontend-host.ts';
import { setPhoneTerminalHost, type PhoneTerminalEvent } from '../shared/mobile/terminal-host.ts';
import { app, BrowserWindow, ClipboardItem, desktopCapturer, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, powerMonitor, protocol, screen, session, shell, clipboard, systemPreferences } from 'electron';
import {execFile} from 'node:child_process';
import {downscaleIcon} from './icon-downscale.ts';
import {BrowserSessionVault} from './browser-session-vault.ts';
import {PLUGIN_SCHEME,PluginUiRegistry} from './plugin-ui.ts';
import {HTML_RENDER_MEASURE_EXPRESSION,HTML_RENDER_SETTLE_EXPRESSION,REPORT_SCHEME,ReportRegistry,capturePage,measurePage,previewPage,printReport,type CaptureWindow,type HtmlPreviewConsoleMessage} from './report-origin.ts';
import {mcpAppNetwork} from '../shared/mcp-apps.ts';
import {HTML_RENDER_FALLBACK} from '../shared/html-render.ts';
import {HtmlRenderStore} from './agent-tools/html-render-store.ts';
import {exportFileName} from '../shared/rich-block.ts';
import {applyThemeSource,savedThemePreference,themeFromSettingsResult,windowBackground} from './theme';
import path from 'node:path';
import { writeProjectExportFile, projectExportFilename } from './project-export-file.ts';
import {createRequire} from 'node:module';
import {ProcessSessions} from '../runtime/process-sessions.ts';
import {ProcessContinuations,processContinuationText} from '../runtime/process-continuations.ts';
import {waitState} from '../runtime/domains/waits.ts';
import {ScopedComputers} from '../runtime/scoped-computers.ts';
import {DesktopWorkspaces,commandAuthority,computerAuthority} from './desktop-workspaces.ts';
import { pathToFileURL } from 'node:url';
import { ARCHIVE_RUNNING_WARNING, type AgentEvent, type Commands, type Snapshot } from '../shared/protocol.ts';
import {chatMenuTemplate,folderMenuTemplate,projectMenuTemplate,popupChoice,type ChatMenuCommand,type FolderMenuCommand,type ProjectMenuCommand} from './chat-menu.ts';
import {attentionAllowed,createAttentionTracker,createSettleTracker,notificationPrefs,notificationsMuted,wantedNotices,type NotificationPrefs} from './chat-notifications.ts';
import { isCommandName } from './commands.ts';
import { createTimelineDeltaEncoder } from './timeline-deltas.ts';
import {createImageMenu} from './image-menu.ts';
import { fileOperation, mutablePath } from '../runtime/file-operations.ts';
import { accessSync, constants as fsConstants, existsSync, readFileSync, promises as fs } from 'node:fs';
import { uniqueDownloadPath } from './download-path.ts';
import { resolveInside } from '../runtime/paths.ts';
import {archiveNames,zipStore} from './zip.ts';
import {BrowserWorkspaceController} from './browser-workspace.ts';
import {registerAgentBrowserHost} from '../runtime/agent-browser-registry.ts';
import {BrowserBridge,BROWSER_BRIDGE_START_KEY} from './agent-tools/browser-bridge.ts';
import {COMPUTER_MCP_LAUNCHER_ENV,writeComputerLauncher} from './agent-tools/computer-launcher.ts';
import {TERMINAL_MCP_LAUNCHER_ENV,TERMINAL_READ_MAX_BYTES,TerminalToolHost} from '../runtime/terminal-agent-tools.ts';
import {BACKGROUND_MCP_LAUNCHER_ENV,BackgroundToolHost,type BackgroundProcesses} from '../runtime/background-agent-tools.ts';
import {accessibilityText,captureSource,captureSources,computerPermissions} from './computer-capture.ts';
import {allowMediaPermission,microphoneAccess} from './microphone.ts';
import {NativePreviewController} from './native-preview.ts';
import { buildMenuTemplate } from './menu.ts';
import {AppUpdater,bundlePathOf,detectInstallMethod,plistString} from './app-updater.ts';
import {applyBrowserCacheTrim,BROWSER_CACHE_LIMITS,startBrowserCacheUpkeep} from './browser-cache.ts';
import {reportFirstLaunch} from './first-launch.ts';
import {createUpdateGate,type UpdateGate} from './update-gate.ts';
import type {UpdateStatus} from '../shared/update-protocol.ts';
import {unpackedPath} from '../runtime/unpacked-path.ts';
import {findBinary} from '../runtime/adapters/shared.ts';
import {createBrowserPasswords} from './browser-passwords.ts';
import {ChromeSignIns} from './chrome-signins.ts';
import {chromeKeychainPassword, chromeRoot} from './chrome-keychain.ts';
import {resolveUpdateChannel} from './update-channel.ts';
import { createQuitCoordinator, quitChoice, quitPrompt, withinDeadline } from './quit-coordinator.ts';
import { loadAgentService, type AgentService } from './service-loader.ts';
import { clampGeometry, DEFAULT_GEOMETRY, MIN_HEIGHT, MIN_WIDTH, planDisplayChange, WindowStateStore, type WindowGeometry } from './window-state.ts';
import {chatIdFromArgs,chatIdFromLink} from './chat-links.ts';
import {parseTaskLink,taskLinkFromArgs,type TaskLink} from '../shared/task-link.ts';
import {createBadgeTracker,createCrashTracker,isRendererCrash} from './app-shell.ts';
import {MENU_CHANNEL,MENU_CLOSE_CHANNEL,type MenuAction} from '../shared/menu-protocol.ts';
import {installProcessGuard} from './process-guard.ts';
import {passwordStoreSwitch} from './linux-launch.ts';
import {shouldThrottleBackground} from './painting-policy.ts';
import {electronSecretBox} from '../runtime/memory-context.ts';
import {ServerSignInWindows} from './server-signin-window.ts';
import { device } from '../shared/device-noun.ts';
import {isDeviceCommand,wireDevices} from './devices/index.ts';


app.setName('Muster Agent');
{const store=passwordStoreSwitch(process.env,process.argv);if(store)app.commandLine.appendSwitch('password-store',store);}
app.setPath('userData', app.commandLine.getSwitchValue('user-data-dir') || path.join(app.getPath('appData'), 'Muster Agent'));
// #1218: the HTTP cache of every session (the built-in browser's profiles above all) is kept under a limit as it is used.
app.commandLine.appendSwitch('disk-cache-size', String(BROWSER_CACHE_LIMITS.httpBytes));
// EXT-10: plugin UI gets its own standard origin (registered before ready), served only through PluginUiRegistry.
protocol.registerSchemesAsPrivileged([
  {scheme:frontendScheme,privileges:{standard:true,secure:true,supportFetchAPI:false,corsEnabled:true}},
  {scheme: PLUGIN_SCHEME, privileges: {standard: true, secure: true, supportFetchAPI: false, corsEnabled: true}},
  // Visuals: untrusted HTML reports (and Canvas pages) get their own origin too (report-origin.ts). No fetch, no CORS: the page is one inline document.
  {scheme: REPORT_SCHEME, privileges: {standard: true, secure: true, supportFetchAPI: false}}]);

/** electron-builder.yml appId: the AppUserModelID of the Windows shortcuts. */
const WINDOWS_APP_ID = 'dev.themuster.agent';

// Single instance: second launch focuses the existing window instead.
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void main().catch((error: unknown) => {
    console.error('Muster Agent startup failed:', error);
    dialog.showErrorBox('Muster Agent could not start', error instanceof Error ? error.message : String(error));
    app.exit(1);
  });
}

async function main(): Promise<void> {
  let window: BrowserWindow | null = null;
  // R3: a throw in a runtime timer or an unawaited promise must never take the app (and every running chat) down.
  installProcessGuard(process, {
    log: line => console.error(line),
    notify: message => { if (window && !window.isDestroyed() && !window.webContents.isLoading()) window.webContents.send('muster:event', {type: 'notice', message} satisfies AgentEvent); },
    onFatal: reason => {
      console.error(`[muster] shutting down after ${reason}`);
      try { dialog.showErrorBox('Muster Agent has to close', `Muster stopped after ${reason}. Your chats are saved; reopen the app to continue.`); } catch {}
      app.exit(1);
    },
  });
  let service: AgentService | null = null;
  let runningChats = 0;
  let updateGate: UpdateGate<UpdateStatus> | undefined;
  /** A background process the agent left running at the end of its turn wakes the chat when it exits. */
  let processContinuations: ProcessContinuations | undefined;
  let stopWaitedProcess: ((chatId: string, processId: string) => void) | undefined;
  let repaintPolicy: (() => void) | undefined;
  let disposal: Promise<void> | undefined;
  let shutdownStarted = false;
  /** #1239: why the runtime is closing; an update install says so, so the interrupted chats can say it too. */
  let quitCause: 'update' | undefined;
  let pendingChatId=chatIdFromArgs(process.argv);
  // muster://task/... from the optional Paperclip plugin: opens the task (the renderer checks the host is a connected server).
  let pendingTaskLink=taskLinkFromArgs(process.argv);
  const openTaskLink=(link:TaskLink)=>{
    if(!service||!window||window.isDestroyed()||window.webContents.isLoading()){pendingTaskLink=link;return;}
    pendingTaskLink=null;onEvent({type:'taskLink',...link});
    if(window.isMinimized())window.restore();window.show();window.focus();
  };
  let openLinkedChat: (id:string)=>Promise<void> = async id=>{pendingChatId=id;};

  const stateStore = new WindowStateStore(app.getPath('userData'));

  app.on('second-instance', (_event,argv) => {
    const linked=chatIdFromArgs(argv);if(linked)void openLinkedChat(linked);
    const task=taskLinkFromArgs(argv);if(task)openTaskLink(task);
    if (window) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    }
  });

  app.on('open-url',(event,url)=>{
    event.preventDefault();
    const linked=chatIdFromLink(url);if(linked)void openLinkedChat(linked);
    const task=parseTaskLink(url);if(task)openTaskLink(task);
  });

  app.on('activate', () => {
    if (window && !window.isDestroyed()) {
      if (window.isMinimized()) window.restore();
      window.show();
      window.focus();
    }
  });

  // #1218: a browser cache marked as over its limit last time is moved aside now, before any session can open it.
  try { applyBrowserCacheTrim(app.getPath('userData')); } catch { /* left for the next start */ }
  // Match the dark renderer with the dark native sidebar material until Settings > Appearance > Theme loads (UX-19).
  nativeTheme.themeSource = 'dark';
  await app.whenReady();
  // Windows: notifications and the taskbar group under the AppUserModelID the installer gave the Start-menu and desktop
  // shortcuts (electron-builder.yml appId); without it toasts are attributed to an unknown app or not shown at all.
  if (process.platform === 'win32') app.setAppUserModelId(WINDOWS_APP_ID);
  app.setAsDefaultProtocolClient('muster');

  // --- Agent service -------------------------------------------------------
  const userData = app.getPath('userData');
  // The picker closes before the personal renderer is constructed. Keep Electron
  // alive across that handoff even if the runtime needs time to start.
  const handoff = () => {};
  app.on('window-all-closed', handoff);
  const {openEntry,finishPersonalHandoff,newOrganisationChat}=await import('./enterprise/entry.ts');
  // #1265: the welcome window paints in the saved theme (the app's dark default on a first run), like the main window after it.
  nativeTheme.themeSource = savedThemePreference(userData) ?? 'dark';
  if(!await openEntry(userData)){app.quit();return;}
  void reportFirstLaunch({
    userData, endpoint: process.env.MUSTER_INSTALL_COUNT_URL ?? '',
    disabled: !app.isPackaged || app.commandLine.hasSwitch('user-data-dir') || process.env.DO_NOT_TRACK === '1' || !!process.env.CI,
  });
  const dataDir = path.join(userData, 'agent-data');
  // Pending approvals/questions badge the dock while the window is not in front.
  const badgeTracker = createBadgeTracker();
  // AUT-05: monitoring notifications follow the user's settings (mute, failures only, attention alerts off).
  let notifyPrefs: NotificationPrefs = notificationPrefs(undefined);
  let pendingAttention = 0;
  const applyBadge = (requested: number): void => {
    pendingAttention = requested;
    const next = attentionAllowed(notifyPrefs, Date.now()) ? requested : 0;
    const focused = window !== null && !window.isDestroyed() && window.isVisible() && window.isFocused();
    const update = badgeTracker(next, focused);
    if (!update) return;
    if (process.platform === 'darwin') {
      app.dock?.setBadge(update.badge);
      if (update.bounce) app.dock?.bounce('informational');
    } else {
      app.setBadgeCount(Number(update.badge) || 0);
      if (update.bounce && window && !window.isDestroyed()) window.flashFrame(true);
    }
  };
  // A run that finishes or fails out of sight gets one OS notification; clicking it opens that chat.
  const settled = createSettleTracker();
  const shownNotifications = new Set<Notification>();
  const notifySettled = (snapshot: Snapshot): void => {
    const focused = window !== null && !window.isDestroyed() && window.isVisible() && window.isFocused();
    lastActiveChatId = snapshot.activeChatId;
    // A run that just woke its chat from snooze already carried its one notification (chatWoke).
    const notices = wantedNotices(settled(snapshot, focused), notifyPrefs, Date.now()).filter(notice => !justWoke.has(notice.chatId));
    justWoke.clear();
    if (!notices.length || !Notification.isSupported()) return;
    for (const notice of notices.slice(0, 3)) {
      const toast = new Notification({ title: notice.title, body: notice.body });
      shownNotifications.add(toast);
      // macOS may never report close for an ignored toast; keep only the newest few alive for their click handlers.
      if (shownNotifications.size > 12) shownNotifications.delete(shownNotifications.values().next().value!);
      toast.on('click', () => { shownNotifications.delete(toast); void openLinkedChat(notice.chatId); });
      toast.on('close', () => shownNotifications.delete(toast));
      toast.show();
    }
  };
  // An approval or question raised out of sight gets one toast, and one reminder shortly before it closes.
  const attentionTracker = createAttentionTracker();
  let lastAttention: Snapshot['attention'];
  // Timers can fire late after a sleep: close every request past its stored deadline so cards and badges follow the clock.
  const sweepAttention = (): Promise<unknown> => loaded.service.invoke('attention.sweep', {}).catch(() => undefined);
  const notifyAttention = (): void => {
    const focused = window !== null && !window.isDestroyed() && window.isVisible() && window.isFocused();
    const notices = attentionTracker(lastAttention, Date.now(), notifyPrefs, focused && lastActiveChatId ? lastActiveChatId : null);
    if (!notices.length || !Notification.isSupported()) return;
    for (const notice of notices.slice(0, 3)) {
      const toast = new Notification({ title: notice.title, body: notice.body });
      shownNotifications.add(toast);
      if (shownNotifications.size > 12) shownNotifications.delete(shownNotifications.values().next().value!);
      toast.on('click', () => { shownNotifications.delete(toast); void openLinkedChat(notice.chatId); });
      toast.on('close', () => shownNotifications.delete(toast));
      toast.show();
    }
  };
  // Snapshots only arrive on change, so reminders need a clock of their own.
  setInterval(() => { if (lastAttention?.totalRequests) { void sweepAttention(); notifyAttention(); } }, 30_000).unref();
  // CHAT-15: a timed or activity wake carries exactly one notification (the runtime emits chatWoke once per transition).
  let lastActiveChatId: string | undefined;
  const justWoke = new Set<string>();
  const notifyWoke = (event: Extract<AgentEvent, {type:'chatWoke'}>): void => {
    if (event.reason === 'manual') return;
    justWoke.add(event.chatId);
    const onScreen = window !== null && !window.isDestroyed() && window.isVisible() && window.isFocused() && lastActiveChatId === event.chatId;
    if (onScreen || notificationsMuted(notifyPrefs, Date.now()) || !Notification.isSupported()) return;
    const toast = new Notification({ title: event.title, body: event.reason === 'time' ? 'Snooze ended' : 'Woke up: new activity' });
    shownNotifications.add(toast);
    if (shownNotifications.size > 12) shownNotifications.delete(shownNotifications.values().next().value!);
    toast.on('click', () => { shownNotifications.delete(toast); void openLinkedChat(event.chatId); });
    toast.on('close', () => shownNotifications.delete(toast));
    toast.show();
  };
  // R3: event delivery runs inside runtime domain code (emit); a delivery fault is logged, never thrown back into it.
  // #326 phase 6: a paired phone watching a terminal hears its output through the phone terminal host below.
  const phoneTerminalListeners = new Set<(event: PhoneTerminalEvent) => void>();
  const timelineDeltas = createTimelineDeltaEncoder();
  const onEvent = (event: AgentEvent): void => {
    if (phoneTerminalListeners.size && (event.type === 'terminalData' || event.type === 'terminalExit')) {
      const forward: PhoneTerminalEvent = event.type === 'terminalData' ? {type: 'data', id: event.id, data: event.data} : {type: 'exit', id: event.id};
      for (const listener of phoneTerminalListeners) { try { listener(forward); } catch { /* a phone's feed never breaks the desktop's */ } }
    }
    try { deliverEvent(event); } catch (error) { console.error(`[muster] event delivery failed (${event.type}):`, error instanceof Error ? error.message : String(error)); } };
  const deliverEvent = (event: AgentEvent): void => {
    if (event.type === 'settingsChanged') { notifyPrefs = notificationPrefs(event.values); applyBadge(pendingAttention); }
    if (event.type === 'chatWoke') notifyWoke(event);
    // #1280: Stop on a chat (or on one entry of its wait list) stops the agent's command behind it.
    if (event.type === 'waitStop') stopWaitedProcess?.(event.chatId, event.sourceId);
    if (event.type === 'snapshot') {
      const before = runningChats;
      runningChats = event.snapshot.chats.filter((c) => c.status === 'running' || c.status === 'stopping').length;
      if ((before === 0) !== (runningChats === 0)) repaintPolicy?.();
      // #449: an update Install that waited for running work starts once nothing runs.
      if (runningChats === 0) updateGate?.idle();
      applyBadge(event.snapshot.attention?.totalRequests ?? 0);
      notifySettled(event.snapshot);
      processContinuations?.observe(event.snapshot.chats);
      lastAttention = event.snapshot.attention;
      notifyAttention();
    }
    if (window && !window.isDestroyed() && window.isVisible()) {
      // #1229: a streaming reply crosses as appends; only events the window really receives move the encoder.
      window.webContents.send('muster:event', timelineDeltas.encode(event));
    }
  };
  let userProcessGroups: () => ReturnType<ProcessSessions['userProcessGroups']> = () => [];
  let terminalAttention: () => ReturnType<ProcessSessions['terminals']['attention']> = () => [];
  let userProcessTargets: () => ReturnType<ProcessSessions['userProcessTargets']> = async () => userProcessGroups();
  // The runtime names this version for Muster's own plugins (#776) and in backups.
  process.env.MUSTER_APP_VERSION ??= app.getVersion();
  const loaded = loadAgentService({ dataDir, onEvent, userProcesses: () => userProcessGroups(), userProcessTargets: () => userProcessTargets(), terminalAttention: () => terminalAttention(), downscaleIcon });
  service = loaded.service;
  void service.invoke('settings.get', {}).then(result => { notifyPrefs = notificationPrefs(result.values); applyBadge(pendingAttention); }, () => {});
  openLinkedChat=async id=>{
    if(!service||!window||window.isDestroyed()||window.webContents.isLoading()) { pendingChatId=id; return; }
    const snapshot=await service.invoke('app.snapshot',undefined);
    if(!snapshot.chats.some(chat=>chat.id===id)) {
      onEvent({type:'notice',message:'This local chat link is not available in this Muster profile.'});
      pendingChatId=null;return;
    }
    // The renderer's selectChat reads the chat's latest page itself (marking it active and read); main never reads the whole history.
    onEvent({type:'snapshot',snapshot:{...snapshot,activeChatId:id}});
    onEvent({type:'chatSelected',chatId:id});
    pendingChatId=null;
    if(window.isMinimized())window.restore();window.show();window.focus();
  };
  // CR-18: new terminals launch the Integrated terminal shell chosen in Preferences (login shell when unset or missing).
  const processes = new ProcessSessions(path.join(dataDir,'process-sessions.json'),async input=>commandAuthority(await loaded.service.invoke('app.snapshot',undefined),dataDir,input),onEvent,undefined,
    {terminal:{shell:async()=>(await loaded.service.invoke('settings.get',{})).values['terminal.shell'],
      // #147: a terminal in a folder on an SSH host is `ssh -t` to the host through its shared connection.
      // #1243: a terminal agent that starts or stops waiting updates Needs you, the Dock badge and toasts.
      onAttention:()=>loaded.service.attentionChanged?.(),
      remote:async folderPath=>{const folder=(await loaded.service.invoke('app.snapshot',undefined)).folders.find(item=>item.path===folderPath);if(!folder)throw new Error('The terminal folder no longer exists.');return loaded.service.invoke('remote.terminal.launch',{folderId:folder.id});}},onExit:session=>{
      // #1280: an agent's command leaves the chat's wait list when it ends.
      if(session.owner==='agent')void loaded.service.invoke('waits.settle',{chatId:session.chatId,sourceId:session.processId,state:waitState(session),text:processContinuationText(session)}).catch(()=>{});
      processContinuations?.exited(session);
    }});
  setPhoneTerminalHost({
    list: async chatId => (await processes.terminals.list({chatId})).map(info => ({id: info.id, title: info.title, status: info.status})),
    snapshot: async id => ({data: (await processes.terminals.snapshot({id})).data}),
    input: async (id, data) => { await processes.terminals.input({id, data}); },
    subscribe: listener => { phoneTerminalListeners.add(listener); return () => { phoneTerminalListeners.delete(listener); }; },
  });
  processContinuations = new ProcessContinuations({
    agentProcesses:chatId=>processes.agentProcesses(chatId),
    // #1280: through the chat's wait list, which batches it with other reports and wakes the chat through the same queue a
    // typed follow-up goes through (it waits for a running turn and holds while the queue is paused).
    enqueue:(chatId,text,requestId,exit)=>loaded.service.invoke('waits.settle',{chatId,sourceId:exit.processId,state:waitState(exit),text,wake:true,requestId}),
  });
  // C3.b4: read_thread_terminal for chats whose user allowed it; consent is re-checked on every call.
  const terminalTools = new TerminalToolHost({dir:path.join(dataDir,'agent-tools','terminal'),execPath:process.execPath,
    allowed:async chatId=>(await loaded.service.invoke('terminalAccess.get',{chatId})).allowed,
    tails:chatId=>processes.terminals.agentTails(chatId,TERMINAL_READ_MAX_BYTES*2)});
  void terminalTools.start().then(launcher=>{process.env[TERMINAL_MCP_LAUNCHER_ENV]=launcher;},error=>console.warn(`Agent terminal tool unavailable: ${error instanceof Error?error.message:String(error)}`));
  // Agent-owned long-running commands: the source of the exit follow-ups above.
  // #1280: each command the agent starts joins its chat's wait list, as a monitor when it watches for something.
  const waitedProcesses:BackgroundProcesses = {
    start:async(input,options)=>{
      const started=await processes.start(input,{owner:'agent'});
      void loaded.service.invoke('waits.register',{chatId:started.chatId,kind:options.monitor?'monitor':'command',sourceId:started.processId,name:started.label,task:input.command}).catch(()=>{});
      return started;
    },
    list:input=>processes.list(input),
    stop:input=>processes.stop(input),
  };
  stopWaitedProcess=(chatId,processId)=>void processes.stop({chatId,processId}).catch(()=>{});
  const backgroundTools = new BackgroundToolHost({dir:path.join(dataDir,'agent-tools','background'),execPath:process.execPath,processes:waitedProcesses});
  void backgroundTools.start().then(launcher=>{process.env[BACKGROUND_MCP_LAUNCHER_ENV]=launcher;},error=>console.warn(`Agent background tool unavailable: ${error instanceof Error?error.message:String(error)}`));
  userProcessGroups = () => processes.userProcessGroups();
  terminalAttention = () => processes.terminals.attention();
  userProcessTargets = () => processes.userProcessTargets();
  const computers = new ScopedComputers({
    maxRunning:Number(process.env.MUSTER_MAX_RUNNING_COMPUTERS),
    appData:dataDir,
    resolveScope:async scope=>computerAuthority(await loaded.service.invoke('app.snapshot',undefined),scope),
    loadCore:async()=>createRequire(__filename)(path.join(__dirname,'../runtime/scoped-computer-core.cjs')),
    onEvent:(event)=>onEvent(event as AgentEvent),
    pickImportPaths:async()=>{
      if(!window||window.isDestroyed())return null;
      const r=await dialog.showOpenDialog(window,{title:'Import into sandbox',properties:['openFile','openDirectory','multiSelections']});
      return r.canceled?null:r.filePaths;
    },
    pickExportPath:async(name)=>{
      if(!window||window.isDestroyed())return null;
      const r=await dialog.showSaveDialog(window,{title:'Export from sandbox',defaultPath:path.join(app.getPath('downloads'),name)});
      return r.canceled||!r.filePath?null:r.filePath;
    },
    // SBX-16: whole-workspace archive (.tar.gz + manifest), destination chosen here, never by the renderer.
    pickArchivePath:async(name)=>{
      if(!window||window.isDestroyed())return null;
      const r=await dialog.showSaveDialog(window,{title:'Export sandbox archive',defaultPath:path.join(app.getPath('downloads'),name),filters:[{name:'Archive',extensions:['tar.gz','tgz']}]});
      return r.canceled||!r.filePath?null:r.filePath;
    },
    // SBX-16: trusted layer sources, snapshotted by content version and mounted read-only at /opt/muster/<id>.
    layerSources:async()=>[
      {id:'skills',label:'Skills (~/.agents/skills)',path:path.join(app.getPath('home'),'.agents','skills')},
      {id:'tools',label:'Sandbox tools',path:path.join(dataDir,'sandbox-tools')},
    ],
  });
  const desktopWork = new DesktopWorkspaces(loaded.service,processes,computers);
  // Sign in to Muster Server inside the app: the server's own page in a window with a per-origin cookie jar. The session cookie goes straight to the runtime (never the renderer).
  const signInWindows = new ServerSignInWindows({onAbandoned:approvalUrl=>{void loaded.service.invoke('paperclip.signin.cancel',{approvalUrl}).catch(()=>undefined);},onSession:(baseUrl,cookie)=>loaded.service.invoke('paperclip.session.set',{baseUrl,cookie}).catch(()=>undefined)});
  // SBX-13: sleep/wake. The runtime pauses timers that would misfire, then on wake fires due work once and re-checks
  // provider sessions; sandboxes are re-inspected here because ScopedComputers lives in main. Lock/unlock are no-ops.
  const forwardPower=(state:'suspend'|'resume'|'lock-screen'|'unlock-screen')=>{
    void loaded.service.power?.({state}).catch(error=>console.warn(`power ${state} failed:`,error instanceof Error?error.message:error));
    if(state==='resume')void sweepAttention();
    if(state==='resume')void computers.recheckAfterWake().catch(()=>undefined);
  };
  powerMonitor.on('suspend',()=>forwardPower('suspend'));
  powerMonitor.on('resume',()=>forwardPower('resume'));
  powerMonitor.on('lock-screen',()=>forwardPower('lock-screen'));
  powerMonitor.on('unlock-screen',()=>forwardPower('unlock-screen'));
  const syncNativeTheme=(theme:ReturnType<typeof themeFromSettingsResult>):void=>{
    if(!applyThemeSource(nativeTheme,theme))return;
    if(process.platform!=='darwin'&&window&&!window.isDestroyed())window.setBackgroundColor(windowBackground(nativeTheme.shouldUseDarkColors));
  };
  void loaded.service.invoke('settings.get',{}).then(result=>syncNativeTheme(themeFromSettingsResult(result)),()=>{});

  // --- Window --------------------------------------------------------------
  const saved = await stateStore.load();
  const displays = screen.getAllDisplays().map((d) => d.bounds);
  const geometry = clampGeometry(saved ?? DEFAULT_GEOMETRY, displays);

  const isMac = process.platform === 'darwin';
  // The window is always created with vibrancy on macOS so its web contents are
  // transparent; Reduce Transparency then swaps the material for a solid
  // colour, and can be toggled at runtime without relaunching.
  const wantsVibrancy = isMac;

  window = new BrowserWindow({
    x: geometry.x,
    y: geometry.y,
    width: geometry.width,
    height: geometry.height,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    show: false,
    title: 'Muster Agent',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: isMac ? { x: 18, y: 18 } : undefined,
    ...(wantsVibrancy
      ? { vibrancy: 'sidebar' as const, visualEffectState: 'active' as const, transparent: false }
      : { backgroundColor: windowBackground(nativeTheme.shouldUseDarkColors) }),
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, '../preload/index.cjs'),
      // The engine stays on; the 'Check spelling' setting toggles it via <html spellcheck> in the renderer.
      spellcheck: true,
      // A visible Agent window must paint streaming text and resize changes
      // even while another app has keyboard focus. Hidden windows are throttled below.
      backgroundThrottling: false, // turned on while idle and unfocused (syncPainting below)
    },
  });
  const nativePreview = new NativePreviewController(window);
  // BRW-06: tab history (auth-bearing URLs, page state) survives restarts only as safeStorage ciphertext. electronSecretBox refuses
  // Linux's hard-coded-key backends (basic_text/unknown), so there tab history is simply not persisted (nothing is written).
  // #843: the key menu fills logins from the person's own 1Password through its `op` CLI (looked up again after a minute).
  let onePasswordCli: {at: number; path: string | undefined} | undefined;
  const browserPasswords = createBrowserPasswords({onePassword: () => {
    if (process.platform === 'win32') return undefined;
    if (!onePasswordCli || Date.now() - onePasswordCli.at > 60_000) onePasswordCli = {at: Date.now(), path: findBinary('op', process.env, app.getPath('home'), ['/opt/homebrew/bin/op', '/usr/local/bin/op'])};
    return onePasswordCli.path;
  }});
  const browserWorkspace = new BrowserWorkspaceController(window, onEvent, undefined, {vault: new BrowserSessionVault(path.join(app.getPath('userData'), 'browser-sessions.json'), electronSecretBox), passwords: browserPasswords});
  window.on('close', () => browserWorkspace.persistSessions());
  registerAgentBrowserHost({clearProfile: profileId => browserWorkspace.removeProfile(profileId)});
  // #911: sign-ins copied from Chrome profiles, one cookie store per profile. Only host names are kept on disk.
  const chromeSignIns = new ChromeSignIns({root: () => chromeRoot(), keychainPassword: () => chromeKeychainPassword(), cookieStore: partition => session.fromPartition(partition).cookies, indexFile: path.join(app.getPath('userData'), 'browser-signins.json')});
  const pluginUi = new PluginUiRegistry();
  if (!protocol.isProtocolHandled(PLUGIN_SCHEME)) protocol.handle(PLUGIN_SCHEME, async request => {
    const response = await pluginUi.respond(request.url);
    return new Response(typeof response.body === 'string' ? response.body : new Uint8Array(response.body), {status: response.status, headers: response.headers});
  });
  // Visuals: HTML reports and Canvas pages, one inline document per random token, served with a no-network CSP (report-origin.ts).
  const reports = new ReportRegistry();
  const serveReport = (request: {url: string}): Response => { const response = reports.respond(request.url); return new Response(response.body, {status: response.status, headers: response.headers}); };
  if (!protocol.isProtocolHandled(REPORT_SCHEME)) protocol.handle(REPORT_SCHEME, serveReport);
  /** A throwaway session for printing a report to PDF: same origin handler, every other request cancelled, no permissions. */
  const reportPrintSession = () => {
    const printSession = session.fromPartition('muster-report-print');
    if (!printSession.protocol.isProtocolHandled(REPORT_SCHEME)) {
      printSession.protocol.handle(REPORT_SCHEME, serveReport);
      printSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
      printSession.setPermissionCheckHandler(() => false);
      printSession.webRequest.onBeforeRequest((details, callback) => callback({cancel: !/^(muster-report|data|blob):/.test(details.url)}));
    }
    return printSession;
  };
  /** #771: render_html(image) draws the page offscreen on a throwaway session: the report origin only, plus https when the page has network. */
  const reportCaptureSession = (network: boolean) => {
    const captureSession = session.fromPartition(network ? 'muster-report-capture-net' : 'muster-report-capture');
    if (!captureSession.protocol.isProtocolHandled(REPORT_SCHEME)) {
      captureSession.protocol.handle(REPORT_SCHEME, serveReport);
      captureSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
      captureSession.setPermissionCheckHandler(() => false);
      captureSession.webRequest.onBeforeRequest((details, callback) => callback({cancel: !(network ? /^(muster-report|data|blob|https):/ : /^(muster-report|data|blob):/).test(details.url)}));
    }
    return captureSession;
  };
  /** #771/#1249: one hidden, offscreen, sandboxed window on the capture session: draws a page for a PNG, a height or preview_html. */
  const pageWindow = ({network}: {network: boolean}): CaptureWindow => {
    const shot = new BrowserWindow({ show: false, width: 728, height: 800, useContentSize: true, webPreferences: { offscreen: true, session: reportCaptureSession(network), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, spellcheck: false } });
    shot.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    shot.webContents.on('will-navigate', event => event.preventDefault());
    const consoleMessages: HtmlPreviewConsoleMessage[] = [];
    const levels = ['log', 'info', 'warning', 'error'] as const;
    shot.webContents.on('console-message', (...args: unknown[]) => {
      const [event, legacyLevel, legacyMessage] = args;
      // Electron passes (event) with level and message on it, or (event, level, message) in older releases.
      const details = event as {level?: unknown; message?: unknown};
      const level = typeof details.level === 'string' ? (details.level === 'warning' || details.level === 'error' || details.level === 'info' ? details.level : 'log') : levels[typeof legacyLevel === 'number' ? Math.max(0, Math.min(3, legacyLevel)) : 0]!;
      const text = typeof details.message === 'string' ? details.message : typeof legacyMessage === 'string' ? legacyMessage : '';
      if (text && consoleMessages.length <= 200) consoleMessages.push({level, text: text.replace(/muster-report:\/\/[a-f0-9]{32}\/index\.html(\?v=\d+)?/g, 'page.html')});
    });
    return {
      loadURL: url => shot.loadURL(url),
      // Read by main from the page's own document once its fonts are ready and two frames have drawn; the page has no channel to main.
      contentHeight: async () => { await shot.webContents.executeJavaScript(HTML_RENDER_SETTLE_EXPRESSION, false); return Number(await shot.webContents.executeJavaScript(HTML_RENDER_MEASURE_EXPRESSION, false)); },
      setSize: (width, height) => shot.setContentSize(width, height),
      capture: async () => (await shot.webContents.capturePage()).toPNG(),
      consoleMessages: () => consoleMessages,
      destroy: () => { if (!shot.isDestroyed()) shot.destroy(); },
    };
  };
  const appAppearance = () => nativeTheme.shouldUseDarkColors ? 'dark' as const : 'light' as const;
  const stockTheme = (appearance: 'light' | 'dark') => ({appearance, variables: HTML_RENDER_FALLBACK[appearance]});
  const capturePagePng = (page: Parameters<typeof capturePage>[1]) => capturePage(reports, page, {theme: stockTheme(appAppearance()), createWindow: pageWindow});
  // #1249: heights are measured in the dark stock theme (colours do not change layout); the preview draws the theme asked for.
  const measurePageHeights = (page: Parameters<typeof measurePage>[1]) => measurePage(reports, page, {theme: stockTheme('dark'), createWindow: pageWindow});
  const previewPageHtml = (html: string, options: {width?: number; appearance?: 'light' | 'dark'; network: boolean}) => previewPage(reports, html, {theme: stockTheme(options.appearance ?? appAppearance()), createWindow: pageWindow, network: options.network, ...(options.width !== undefined ? {width: options.width} : {})});
  // RUN-X1: the agent drives this same browser through the muster_browser MCP bridge; each chat's tab shows in the right pane.
  // #html-preview: pages agents show inline (render_html) and workspace .html files opened with preview_open.
  const htmlRenders = new HtmlRenderStore(path.join(dataDir,'html-renders'));
  const browserBridge = new BrowserBridge({dir:path.join(dataDir,'agent-tools'),browser:browserWorkspace,execPath:process.execPath,script:unpackedPath(path.join(__dirname,'browser-mcp.cjs')),
    renders:htmlRenders,capture:capturePagePng,measure:measurePageHeights,preview:previewPageHtml,imagesDir:path.join(dataDir,'html-render-images'),realpath:file=>fs.realpath(file),readFile:async file=>{const stat=await fs.stat(file);if(!stat.isFile())throw new Error('Not a file.');if(stat.size>4_000_000)throw new Error(`This file is ${(stat.size/1_000_000).toFixed(1)} MB; previews take at most 4 MB. Serve it with a dev server and preview its URL instead.`);return fs.readFile(file,'utf8');},
    updateVisual:input=>loaded.service.invoke('artifacts.visual.agentUpdate',input),
    snapshot:()=>loaded.service.invoke('app.snapshot',undefined),lease:chatId=>loaded.service.invoke('computer.lease',{chatId}),park:chatId=>loaded.service.invoke('computer.park',{chatId}),emit:onEvent});
  // #387/#424: started now (retried once), and again on first use if that failed; HTTP routes call it in-process.
  const startBrowserBridge=()=>browserBridge.ensureStarted().then(launcher=>{process.env.MUSTER_BROWSER_MCP_LAUNCHER=launcher;return launcher;});
  (globalThis as Record<symbol,unknown>)[BROWSER_BRIDGE_START_KEY]=startBrowserBridge;
  const unregisterBrowserCaller=browserBridge.register();
  void startBrowserBridge().catch(error=>console.warn(`Agent browser bridge unavailable: ${error instanceof Error?error.message:String(error)}`));
  // #721: Muster's own computer use (macOS), so desktop apps work without another app's plugin installed.
  try { const launcher=writeComputerLauncher({dir:path.join(dataDir,'agent-tools'),execPath:process.execPath,script:unpackedPath(path.join(__dirname,'computer-mcp.cjs')),helper:unpackedPath(path.join(__dirname,'muster-computer'))}); if (launcher) process.env[COMPUTER_MCP_LAUNCHER_ENV]=launcher; }
  catch (error) { console.warn(`Muster computer use unavailable: ${error instanceof Error?error.message:String(error)}`); }
  window.on('hide',()=>nativePreview.hide());
  window.on('closed',()=>nativePreview.hide());
  window.webContents.on('did-start-loading',()=>{nativePreview.hide();processes.detachAll();timelineDeltas.reset();});
  if (geometry.maximized) window.maximize();
  window.once('ready-to-show', () => { window?.show(); finishPersonalHandoff(); });

  // --- Appearance: follow Reduce Transparency live -------------------------
  let reducedTransparency: boolean | null = null;
  const syncTransparency = (): void => {
    if (!isMac || !window || window.isDestroyed()) return;
    const reduce = nativeTheme.prefersReducedTransparency;
    if (reduce === reducedTransparency) return;
    // setBackgroundColor also paints the web contents, so the transparent base must come back before the material does.
    if (!reduce && reducedTransparency) window.setBackgroundColor('#00000000');
    reducedTransparency = reduce;
    window.setVibrancy(reduce ? null : 'sidebar');
    if (reduce) window.setBackgroundColor('#111111');
  };
  syncTransparency();
  nativeTheme.on('updated', syncTransparency);
  // Re-apply the unfiltered count: passing the muted (0) count would forget the requests still pending.
  window.on('blur', () => applyBadge(pendingAttention));
  window.on('focus', () => { applyBadge(pendingAttention); if (!isMac) window?.flashFrame(false); });

  // --- Renderer crash recovery ---------------------------------------------
  const crashes = createCrashTracker();
  let recoveringRenderer = false;
  let unresponsiveDialog: AbortController | null = null;
  window.webContents.on('render-process-gone', (_event, details) => {
    if (!window || window.isDestroyed() || shutdownStarted) return;
    if (!isRendererCrash(details.reason)) return;
    if (recoveringRenderer) { recoveringRenderer = false; window.webContents.reload(); return; }
    if (crashes.record(Date.now()) === 'reload') {
      window.webContents.once('did-finish-load', () => send({ type: 'notice', message: 'The window was reloaded after it stopped unexpectedly. Running work continued in the background.' }));
      window.webContents.reload();
      return;
    }
    void dialog.showMessageBox(window, {
      type: 'error',
      buttons: ['Reload', 'Quit'],
      defaultId: 0,
      cancelId: 0,
      message: 'The Muster window stopped again.',
      detail: `The window crashed twice within a minute (${details.reason}). Agent runs and background commands keep going in the host process; reloading restores the interface.`,
    }).then(({ response }) => {
      if (!window || window.isDestroyed()) return;
      if (response === 0) window.webContents.reload();
      else app.quit();
    });
  });
  window.webContents.on('unresponsive', () => {
    if (!window || window.isDestroyed() || unresponsiveDialog || shutdownStarted) return;
    const pending = unresponsiveDialog = new AbortController();
    void dialog.showMessageBox(window, {
      signal: pending.signal,
      type: 'warning',
      buttons: ['Wait', 'Reload'],
      defaultId: 0,
      cancelId: 0,
      message: 'The Muster window is not responding.',
      detail: 'Waiting keeps everything as it is. Reloading restarts only the interface; agent runs and background commands are not interrupted.',
    }).then(({ response }) => {
      if (unresponsiveDialog === pending) unresponsiveDialog = null;
      if (pending.signal.aborted || !window || window.isDestroyed() || response !== 1) return;
      // A hung renderer cannot honour reload(); ending it is expected, not a crash to count.
      recoveringRenderer = true;
      window.webContents.forcefullyCrashRenderer();
    });
  });
  // The renderer recovered on its own: the question no longer applies.
  window.webContents.on('responsive', () => unresponsiveDialog?.abort());

  // --- Displays: keep the window reachable when a screen goes away ----------
  const followDisplays = (): void => {
    if (!window || window.isDestroyed() || window.isFullScreen()) return;
    const bounds = window.getBounds();
    const plan = planDisplayChange({ ...bounds, maximized: window.isMaximized() }, screen.getAllDisplays().map((d) => d.bounds));
    if (plan.kind === 'keep') return;
    window.setSize(plan.width, plan.height);
    if (plan.kind === 'center') window.center();
  };
  screen.on('display-removed', followDisplays);
  screen.on('display-metrics-changed', followDisplays);
  const syncPainting = () => {
    if (!window || window.isDestroyed()) return;
    window.webContents.setBackgroundThrottling(shouldThrottleBackground({visible: window.isVisible(), minimized: window.isMinimized(), focused: window.isFocused(), runningChats}));
  };
  // Full-rate timers and rAF only while a run streams into a window the user can see; an idle, unfocused window may throttle.
  repaintPolicy = syncPainting;
  window.on('focus', syncPainting);
  window.on('blur', syncPainting);
  window.on('hide', syncPainting);
  window.on('minimize', syncPainting);
  window.on('restore', syncPainting);
  window.on('show', () => {
    syncPainting();
    if (!service) return;
    void service.invoke('app.snapshot', undefined).then((snapshot) => {
      onEvent({ type: 'snapshot', snapshot });
      // Events were held back while hidden: the renderer re-reads the rows it shows, not the whole history.
      if (snapshot.activeChatId) onEvent({ type: 'timelineStale', chatId: snapshot.activeChatId });
    }).catch((error: Error) => onEvent({ type: 'notice', message: error.message }));
  });

  // --- Navigation hardening: renderer is app-local only --------------------
  const rendererEntry = path.join(__dirname, '../renderer/index.html');
  const rendererURL = pathToFileURL(rendererEntry).href;
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  // Subframes may only load a registered plugin UI origin (EXT-10); everything else, and every main-frame navigation, is refused.
  window.webContents.on('will-frame-navigate', (event) => { if (!event.isMainFrame && (pluginUi.allows(event.url) || reports.allows(event.url) || event.url === 'about:srcdoc')) return; event.preventDefault(); });
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  // #840: dictation may open the microphone (audio only, from the app page in this window); everything else is refused.
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => callback(allowMediaPermission({
    permission, mediaTypes: (details as { mediaTypes?: string[] }).mediaTypes, requestingUrl: details.requestingUrl,
    fromAppWindow: window !== null && !window.isDestroyed() && wc === window.webContents, rendererURL })));

  // --- IPC: single validated entry point -----------------------------------
  // --- Self-update (src/main/app-updater.ts) --------------------------------
  const bundle=bundlePathOf(process.execPath);
  // Any .app bundle (release or preview) carries its own keys; a dev `electron .` run has no MusterUpdateRepo.
  const infoPlist=bundle?(()=>{try{return readFileSync(path.join(bundle,'Contents/Info.plist'),'utf8');}catch{return '';}})():'';
  // Windows and Linux builds carry their update source in the packaged package.json (electron-builder extraMetadata).
  const packagedMeta:{musterUpdateRepo?:string;musterUpdateChannel?:string}=app.isPackaged?(()=>{try{return JSON.parse(readFileSync(path.join(app.getAppPath(),'package.json'),'utf8'));}catch{return {};}})():{};
  const install=detectInstallMethod({platform:process.platform,exe:process.execPath,env:process.env,packaged:app.isPackaged,exists:existsSync,
    writable:dir=>{try{accessSync(dir,fsConstants.W_OK);return true;}catch{return false;}}});
  const updater=new AppUpdater({
    current:plistString(infoPlist,'CFBundleShortVersionString')??app.getVersion(),
    arch:process.arch,
    exe:process.execPath,
    repo:plistString(infoPlist,'MusterUpdateRepo')??packagedMeta.musterUpdateRepo,
    channel:resolveUpdateChannel({bundle:plistString(infoPlist,'MusterUpdateChannel')??packagedMeta.musterUpdateChannel,env:process.env}),
    settingsFile:path.join(app.getPath('userData'),'updates.json'),
    stagingDir:path.join(app.getPath('userData'),'pending-update'),
    // Windows: the last verified installer, the base of the next differential download.
    cacheDir:path.join(app.getPath('userData'),'update-cache'),
    install,
    emit:status=>{if(window&&!window.isDestroyed())window.webContents.send('muster:event',{type:'updateStatus',status} satisfies AgentEvent);},
    quit:()=>{quitCause='update';app.quit();},
    openExternal:url=>{void shell.openExternal(url);},
  });
  updateGate=createUpdateGate({running:()=>runningChats,install:()=>updater.install(),notify:message=>{if(window&&!window.isDestroyed())window.webContents.send('muster:event',{type:'notice',message} satisfies AgentEvent);}});
  void updater.start();
  startBrowserCacheUpkeep(userData);
  app.on('browser-window-focus', () => updater.checkIfStale());

  const isTrustedSender = (frame: Electron.WebFrameMain | null, senderId: number): boolean =>
    window !== null && !window.isDestroyed() &&
    senderId === window.webContents.id &&
    frame !== null && frame === window.webContents.mainFrame &&
    frame.url.split('#')[0] === rendererURL;

  // #363 Devices: simulators and emulators, the loopback helper, and the agent's muster_device tools (main owns all of it).
  const devices = wireDevices({ipcMain, window:()=>window, trusted:event=>isTrustedSender(event.senderFrame,event.sender.id),
    userData:app.getPath('userData'), manifestDir:unpackedPath(path.join(__dirname,'device-helper')), toolsDir:path.join(dataDir,'agent-tools','devices'), execPath:process.execPath,
    emit:onEvent,
    chat:async chatId=>{const chat=(await loaded.service.invoke('app.snapshot',undefined)).chats.find(item=>item.id===chatId);return chat?{mode:chat.mode,...(chat.permissionMode?{permissionMode:chat.permissionMode}:{})}:undefined;},
    chooseApk:async()=>{const options={title:'Install an APK',buttonLabel:'Install',properties:['openFile'] as Array<'openFile'>,filters:[{name:'Android app',extensions:['apk']}]};const result=window?await dialog.showOpenDialog(window,options):await dialog.showOpenDialog(options);return result.canceled?null:result.filePaths[0]??null;}});

  ipcMain.handle('muster:invoke', async (event, command: unknown, input: unknown) => {
    if (!isTrustedSender(event.senderFrame, event.sender.id)) {
      throw new Error('Rejected IPC from untrusted sender.');
    }
    if(shutdownStarted)throw new Error('Muster is stopping and saving work.');
    if (!isCommandName(command)) {
      throw new Error('Unknown command.');
    }
    if (isDeviceCommand(command)) return devices.invoke(command, input as never);
    switch(command) {
      case 'updates.status': return updater.snapshot();
      case 'updates.check': return updater.check();
      case 'updates.setAutoCheck': {
        const request=input as Commands['updates.setAutoCheck']['input'];
        if(!request||typeof request.enabled!=='boolean')throw new Error('Invalid update setting.');
        return updater.setAutoCheck(request.enabled);
      }
      // #449: never install (and quit) over running turns; it waits for them and says so.
      case 'updates.install': return (await updateGate!.install()) ?? updater.snapshot();
      case 'chat.contextMenu': {
        const request=input as Commands['chat.contextMenu']['input'];
        if(!request||typeof request.id!=='string'||request.id.length>256||!Number.isFinite(request.x)||!Number.isFinite(request.y)||(request.surface!==undefined&&request.surface!=='sidebar'&&request.surface!=='header'))throw new Error('Invalid chat menu request.');
        if(!service||!window||window.isDestroyed())throw new Error('Agent service is unavailable.');
        const snapshot=await service.invoke('app.snapshot',undefined);
        const chat=snapshot.chats.find(item=>item.id===request.id);
        if(!chat)throw new Error('Chat no longer exists.');
        const scale=window.webContents.getZoomFactor()||1;
        const chatFolder=chat.folderId?snapshot.folders.find(item=>item.id===chat.folderId&&!item.missing):undefined;
        const openIn=chatFolder?await service.invoke('files.openFolderWith.apps',undefined).then(result=>result.apps,()=>[]):[];
        const command=await popupChoice<ChatMenuCommand>((pick,closed)=>Menu.buildFromTemplate(chatMenuTemplate({chat,folders:snapshot.folders,projects:snapshot.projects,surface:request.surface??'sidebar',openIn},pick))
          .popup({window:window!,x:Math.round(request.x/scale),y:Math.round(request.y/scale),callback:closed}));
        return command?runChatMenuCommand(chat.id,command):null;
      }
      case 'folder.contextMenu': {
        const request=input as Commands['folder.contextMenu']['input'];
        if(!request||typeof request.id!=='string'||request.id.length>256||!Number.isFinite(request.x)||!Number.isFinite(request.y)||(request.run!==undefined&&request.run!=='relink'))throw new Error('Invalid folder menu request.');
        if(!service||!window||window.isDestroyed())throw new Error('Agent service is unavailable.');
        const folders=(await service.invoke('app.snapshot',undefined)).folders,folder=folders.find(item=>item.id===request.id);
        if(!folder)throw new Error('Folder no longer exists.');
        if(request.run==='relink')return runFolderMenuCommand(folder.id,{kind:'relink'});
        const scale=window.webContents.getZoomFactor()||1;
        const command=await popupChoice<FolderMenuCommand>((pick,closed)=>Menu.buildFromTemplate(folderMenuTemplate(folder,pick,{first:folders[0]?.id===folder.id,last:folders[folders.length-1]?.id===folder.id}))
          .popup({window:window!,x:Math.round(request.x/scale),y:Math.round(request.y/scale),callback:closed}));
        return command?runFolderMenuCommand(folder.id,command):null;
      }
      case 'project.contextMenu': {
        const request=input as Commands['project.contextMenu']['input'];
        if(!request||typeof request.id!=='string'||request.id.length>256||!Number.isFinite(request.x)||!Number.isFinite(request.y))throw new Error('Invalid project menu request.');
        if(!service||!window||window.isDestroyed())throw new Error('Agent service is unavailable.');
        const project=(await service.invoke('app.snapshot',undefined)).projects.find(item=>item.id===request.id);
        if(!project)throw new Error('Project no longer exists.');
        const scale=window.webContents.getZoomFactor()||1;
        return popupChoice<ProjectMenuCommand>((pick,closed)=>Menu.buildFromTemplate(projectMenuTemplate(project,pick))
          .popup({window:window!,x:Math.round(request.x/scale),y:Math.round(request.y/scale),callback:closed}));
      }
      case 'image.contextMenu':
      case 'image.copy': {
        if(!service||!window||window.isDestroyed())throw new Error('Agent service is unavailable.');
        const owner=window,runtime=service,scale=owner.webContents.getZoomFactor()||1;
        const images=createImageMenu({
          locate:image=>runtime.invoke('files.image.locate',image),
          apps:file=>runtime.invoke('files.openWith.apps',{path:file}).then(result=>result.apps),
          openWith:(file,appId)=>runtime.invoke('files.external.openWith',{path:file,app:appId}),
          popup:(build,x,y)=>popupChoice((pick,closed)=>Menu.buildFromTemplate(build(pick)).popup({window:owner,x:Math.round(x/scale),y:Math.round(y/scale),callback:closed})),
          // The clipboard takes a PNG item; pasting into another app gives the picture itself.
          clipboard:{writeImage:picture=>clipboard.write([new ClipboardItem({'image/png':new Blob([new Uint8Array((picture as Electron.NativeImage).toPNG())],{type:'image/png'})})]),writeText:text=>clipboard.writeText(text)},imageFromPath:file=>nativeImage.createFromPath(file),imageFromDataURL:url=>nativeImage.createFromDataURL(url),
          reveal:file=>shell.showItemInFolder(file),
          saveDialog:async defaultPath=>{const result=await dialog.showSaveDialog(owner,{title:'Save Image As',defaultPath});return result.canceled||!result.filePath?null:result.filePath;},
          copyFile:(from,to)=>fs.copyFile(from,to),downloads:app.getPath('downloads'),fileManager:device().fileManager,
        });
        return command==='image.copy'?images.copy(input as Commands['image.copy']['input']):images.contextMenu(input as Commands['image.contextMenu']['input']);
      }
      case 'chat.update': {
        // Archiving never stops work; say so before it happens, for every entry point (menu, shortcut, hover button).
        const request=input as Commands['chat.update']['input'];
        if(request?.archived===true&&request.acknowledgeRunning!==true&&service&&typeof request.id==='string'&&!(await confirmArchive(request.id))){
          const snapshot=await service.invoke('app.snapshot',undefined);
          onEvent({type:'snapshot',snapshot});// undoes the renderer's optimistic archive
          const chat=snapshot.chats.find(item=>item.id===request.id);
          if(chat)return chat;
        }
        break;
      }
      case 'computer.permissions': return computerPermissions(systemPreferences);
      case 'dictation.microphone': return microphoneAccess(systemPreferences);
      case 'computer.captureSources': return captureSources(desktopCapturer,window?.getMediaSourceId());
      case 'computer.captureSource': return captureSource(desktopCapturer,(input as Commands['computer.captureSource']['input'])?.id);
      case 'computer.accessibilityText': return accessibilityText((input as Commands['computer.accessibilityText']['input'])?.id,systemPreferences,(file,args)=>new Promise((resolve,reject)=>execFile(file,args,{timeout:8000,maxBuffer:1024*1024},(error,stdout,stderr)=>error?reject(new Error(String(stderr||error.message))):resolve(String(stdout)))));
      case 'plugins.ui.open': {
        if(!service)throw new Error('Agent service is unavailable.');
        const request=input as Commands['plugins.ui.open']['input'];
        return pluginUi.register(await service.invoke('plugins.ui.entry',{pluginId:request?.pluginId,app:request?.app}));
      }
      case 'reports.open': {
        const request = input as Commands['reports.open']['input'];
        if (!request || typeof request.html !== 'string' || (request.scripts !== undefined && typeof request.scripts !== 'boolean')) throw new Error('Nothing to show.');
        const { url, token } = reports.register({ html: request.html, ...(request.scripts === false ? { scripts: false } : {}), ...(typeof request.key === 'string' ? { key: request.key } : {}), ...(request.themed === true ? { themed: true } : {}), ...(request.scripts === false && request.measure === true ? { measure: true } : {}) });
        return { url, token };
      }
      case 'htmlRenders.open': {
        // The page comes from main's own store, and so does its network grant: the renderer only names the page.
        const page = htmlRenders.view((input as Commands['htmlRenders.open']['input'])?.id);
        if (!page) throw new Error('This page is no longer available.');
        const { url, token } = reports.register({ html: page.html, scripts: true, themed: true, key: `render:${page.id}:${page.networkAllowed ? 'net' : 'local'}`, network: page.networkAllowed });
        return { url, token, page };
      }
      case 'mcpApps.open': {
        // #844: the runtime reads the app from the row's own MCP server and says whether the person allowed its network; main
        // serves it scripts-only from its own origin, with only the declared hosts and only after that grant.
        if (!service) throw new Error('Agent service is unavailable.');
        const request = input as Commands['mcpApps.open']['input'];
        const app = await service.invoke('mcp.apps.open', { chatId: request?.chatId, itemId: request?.itemId });
        const { url, token } = reports.register({ html: app.html, scripts: true, key: `mcp-app:${request.itemId}:${app.networkAllowed ? 'net' : 'local'}`, network: mcpAppNetwork(app) });
        return { url, token, app };
      }
      case 'htmlRenders.allowNetwork': return htmlRenders.allowNetwork((input as Commands['htmlRenders.allowNetwork']['input'])?.id);
      case 'previews.open': { const request = input as Commands['previews.open']['input']; return browserBridge.openPreview(request?.chatId, request?.url, request?.panel === true); }
      case 'reports.pdf': {
        if (!window || window.isDestroyed()) throw new Error('The window is unavailable.');
        const request = input as Commands['reports.pdf']['input'];
        if (!request || typeof request.token !== 'string' || !/^[a-f0-9]{32}$/.test(request.token) || (request.title !== undefined && (typeof request.title !== 'string' || request.title.length > 400))) throw new Error('Invalid PDF export request.');
        const token = request.token;
        if (!reports.html(token)) throw new Error('This report has expired. Reopen it from the conversation and try again.');
        const target = await dialog.showSaveDialog(window, { title: 'Export report as PDF', defaultPath: path.join(app.getPath('documents'), exportFileName(request.title ?? 'Report', 'pdf')), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
        if (target.canceled || !target.filePath) return { saved: false };
        const pdf = await printReport(reports, token, { createWindow: () => {
          const printer = new BrowserWindow({ show: false, webPreferences: { session: reportPrintSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, spellcheck: false } });
          printer.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
          printer.webContents.on('will-navigate', event => event.preventDefault());
          return { loadURL: url => printer.loadURL(url), printToPDF: options => printer.webContents.printToPDF(options), destroy: () => { if (!printer.isDestroyed()) printer.destroy(); } };
        } });
        await fs.writeFile(target.filePath, pdf);
        return { saved: true, fileName: path.basename(target.filePath) };
      }
      case 'browser.open': return browserWorkspace.open(input as Commands['browser.open']['input']);
      case 'browser.navigate': return browserWorkspace.navigate(input as Commands['browser.navigate']['input']);
      case 'browser.position': return browserWorkspace.position(input as Commands['browser.position']['input'], () => nativePreview.hide());
      case 'browser.hide': return browserWorkspace.hide(input as Commands['browser.hide']['input']);
      case 'browser.close': return browserWorkspace.close((input as Commands['browser.close']['input'])?.owner);
      case 'browser.back': return browserWorkspace.back((input as Commands['browser.back']['input'])?.owner);
      case 'browser.forward': return browserWorkspace.forward((input as Commands['browser.forward']['input'])?.owner);
      case 'browser.reload': return browserWorkspace.reload((input as Commands['browser.reload']['input'])?.owner);
      case 'browser.stop': return browserWorkspace.stop((input as Commands['browser.stop']['input'])?.owner);
      case 'browser.status': return browserWorkspace.status((input as Commands['browser.status']['input'])?.owner);
      case 'browser.release': return browserWorkspace.release((input as Commands['browser.release']['input'])?.owner);
      case 'browser.openExternal': await shell.openExternal(browserWorkspace.externalURL((input as Commands['browser.openExternal']['input'])?.owner));return;
      case 'browser.console': return browserWorkspace.console(input as Commands['browser.console']['input']);
      case 'browser.setViewport': return browserWorkspace.setViewport(input as Commands['browser.setViewport']['input']);
      case 'browser.capture': return browserWorkspace.capture(input as Commands['browser.capture']['input']);
      case 'browser.pickElement': return browserWorkspace.pickElement((input as Commands['browser.pickElement']['input'])?.owner);
      case 'browser.cancelPick': return browserWorkspace.cancelPick((input as Commands['browser.cancelPick']['input'])?.owner);
      case 'browser.clearData': {
        const profileId=(input as Commands['browser.clearData']['input'])?.profileId;
        await browserWorkspace.clearData(profileId);
        if(typeof profileId==='string' && profileId.startsWith('chrome-'))chromeSignIns.forget(profileId);
        return;
      }
      case 'browser.signins': {
        const status=chromeSignIns.status();
        return {available:status.available,...(status.reason?{reason:status.reason}:{}),profiles:status.profiles.map(({id,name,email,imported})=>({id,name,...(email?{email}:{}),...(imported?{imported}:{})}))};
      }
      case 'browser.importSignins': {
        const profileId=(input as Commands['browser.importSignins']['input'])?.profileId;
        if(typeof profileId!=='string' || !/^chrome-[a-z0-9-]{1,56}$/.test(profileId))throw new Error('Choose a Chrome profile.');
        return chromeSignIns.importProfile(profileId);
      }
      case 'browser.routeSignin': {
        const {url,used}=(input as Partial<Commands['browser.routeSignin']['input']>|undefined)??{};
        if(typeof url!=='string')return {profileId:null};
        if(typeof used==='string')chromeSignIns.used(url,used);
        return {profileId:chromeSignIns.siteProfile(url)??null};
      }
      case 'browser.closePopup': return browserWorkspace.closePopup((input as Commands['browser.closePopup']['input'])?.owner);
      case 'browser.passwords': return browserWorkspace.passwordLogins((input as Commands['browser.passwords']['input'])?.owner);
      case 'browser.fillLogin': return browserWorkspace.fillLogin(input as Commands['browser.fillLogin']['input']);
      case 'browser.download': {
        const request=input as Commands['browser.download']['input'];
        if(request?.action==='reveal')shell.showItemInFolder(browserWorkspace.downloadPath(request.owner,request.id));
        return browserWorkspace.download(request);
      }
      case 'browser.profiles': {
        // Scoped profile ids name a folder or Project; label them with what the user calls it.
        const snapshot=service?await service.invoke('app.snapshot',undefined).catch(()=>undefined):undefined;
        return browserWorkspace.profiles().map(profile=>{
          const [, kind, id]=/^(folder|project)-(.+)$/.exec(profile.id)??[];
          const name=kind==='folder'?snapshot?.folders.find(item=>item.id===id)?.name:kind==='project'?snapshot?.projects.find(item=>item.id===id)?.name:undefined;
          return name?{...profile,label:name}:profile;
        });
      }
    }
    if(command==='files.nativeAvailable')return nativePreview.available();
    if(command==='files.nativeHide'){const owner=(input as {owner:string})?.owner;if(typeof owner!=='string')throw new Error('Invalid preview owner.');nativePreview.hide(owner);return;}
    if(command==='files.nativePosition'){const request=input as Commands['files.nativePosition']['input'];nativePreview.position(request?.owner,request?.bounds);return;}
    if(command==='files.nativeShow'){
      browserWorkspace.hideAll(true);
      const request=input as Commands['files.nativeShow']['input'];
      if(!request || typeof request.folderId!=='string')throw new Error('Invalid preview request.');
      return nativePreview.show(request,async()=>{
        if(!service)throw new Error('Agent service unavailable.');
        const snapshot=await service.invoke('app.snapshot',undefined);
        const folder=snapshot.folders.find(f=>f.id===request.folderId);
        if(!folder)throw new Error('Folder does not exist.');
        return folder.path;
      });
    }
    if(command==='files.saveCopy'){
      if(!service||!window||window.isDestroyed())throw new Error('Agent service is unavailable.');
      const request=input as Commands['files.saveCopy']['input'];
      if(!request||typeof request.folderId!=='string'||typeof request.path!=='string'||!request.path||request.path.length>4096)throw new Error('Invalid Save a copy request.');
      const folder=(await service.invoke('app.snapshot',undefined)).folders.find(item=>item.id===request.folderId);
      if(!folder||folder.missing)throw new Error('Folder does not exist.');
      const source=await resolveInside(folder.path,request.path);// symlink and .. escapes are refused before anything is read
      if(!(await fs.stat(source)).isFile())throw new Error('Only files can be saved as a copy.');
      const result=await dialog.showSaveDialog(window,{title:'Save a Copy',defaultPath:path.join(app.getPath('downloads'),path.basename(source))});
      if(result.canceled||!result.filePath)return {saved:false};
      await fs.copyFile(source,result.filePath);
      return {saved:true,fileName:path.basename(result.filePath)};
    }
    if(command==='files.downloadImages'){
      if(!service||!window||window.isDestroyed())throw new Error('Agent service is unavailable.');
      const request=input as Commands['files.downloadImages']['input'];
      if(!request||typeof request.chatId!=='string'||!Array.isArray(request.images)||request.images.length<1||request.images.length>60)throw new Error('Invalid Download all request.');
      // Every image is read through the preview gates: a folder image stays inside its folder, any other path must be named by this chat's own rows.
      const files:{path:string;data:Buffer}[]=[];
      for(const image of request.images){
        if(!image||typeof image.path!=='string'||!image.path||image.path.length>4096||(image.folderId!==undefined&&typeof image.folderId!=='string'))throw new Error('Invalid Download all request.');
        const asset=image.folderId?await service.invoke('files.asset',{folderId:image.folderId,path:image.path}):await service.invoke('files.chatImage',{chatId:request.chatId,path:image.path});
        files.push({path:image.path,data:Buffer.from(asset.dataUrl.slice(asset.dataUrl.indexOf(',')+1),'base64')});
      }
      const names=archiveNames(files.map(file=>file.path));
      const result=await dialog.showSaveDialog(window,{title:'Download images',defaultPath:path.join(app.getPath('downloads'),'muster-images.zip'),filters:[{name:'Zip archive',extensions:['zip']}]});
      if(result.canceled||!result.filePath)return {saved:false};
      await fs.writeFile(result.filePath,zipStore(files.map((file,index)=>({name:names[index]!,data:file.data}))));
      return {saved:true,fileName:path.basename(result.filePath),count:files.length};
    }
    if(command==='paperclip.output.save'){
      if(!service||!window||window.isDestroyed())throw new Error('Agent service is unavailable.');
      const request=input as Commands['paperclip.output.save']['input'];
      if(!request||typeof request.id!=='string'||!request.id||request.id.length>200||(request.projectId!==undefined&&typeof request.projectId!=='string'))throw new Error('Invalid Download request.');
      // The runtime fetches with the connection's own sign-in into the private cache; main only writes what the person chose.
      const file=await service.invoke('paperclip.output.fetch',{id:request.id,...(request.projectId?{projectId:request.projectId}:{}),preferServer:true});
      if(file.kind!=='cached'||!file.path)throw new Error('The server has no file to download for this output.');
      const result=await dialog.showSaveDialog(window,{title:'Download',defaultPath:path.join(app.getPath('downloads'),file.name)});
      if(result.canceled||!result.filePath)return {saved:false};
      await fs.copyFile(file.path,result.filePath);
      return {saved:true,fileName:path.basename(result.filePath)};
    }
    if(command==='paperclip.file.save'){
      if(!service||!window||window.isDestroyed())throw new Error('Agent service is unavailable.');
      const request=input as Commands['paperclip.file.save']['input'];
      if(!request||typeof request.id!=='string'||!/^[0-9a-f-]{36}$/.test(request.id)||(request.sha256!==undefined&&!/^[0-9a-f]{64}$/.test(String(request.sha256))))throw new Error('Invalid Download request.');
      // The runtime downloads with this connection's sign-in and checks the SHA-256; main only puts the checked copy into Downloads.
      const file=await service.invoke('paperclip.file.fetch',{id:request.id,...(request.sha256?{sha256:request.sha256}:{})});
      if(file.kind!=='cached'||!file.path)throw new Error('The server has no file to download.');
      const target=await uniqueDownloadPath(app.getPath('downloads'),file.name);
      await fs.copyFile(file.path,target,fsConstants.COPYFILE_EXCL);
      shell.showItemInFolder(target);
      return {saved:true,fileName:path.basename(target)};
    }
    if(command==='chat.export.file'){
      if(!service||!window||window.isDestroyed())throw new Error('Agent service is unavailable.');
      const request=input as Commands['chat.export.file']['input'];
      if(!request||typeof request.id!=='string'||request.id.length>256)throw new Error('Invalid chat export request.');
      const data=await service.invoke('chat.export',{id:request.id,format:request.format,...(request.redact===false?{redact:false}:{})});
      const filter=request.format==='json'?{name:'JSON',extensions:['json']}:request.format==='html'?{name:'Web page',extensions:['html']}:{name:'Markdown',extensions:['md']};
      const result=await dialog.showSaveDialog(window,{title:'Export Conversation',defaultPath:path.join(app.getPath('documents'),data.fileName),filters:[filter]});
      if(result.canceled||!result.filePath)return {saved:false};
      await writeProjectExportFile(result.filePath,data.text);
      return {saved:true,fileName:path.basename(result.filePath)};
    }
    if(command==='project.export.file'){
      if(!service||!window||window.isDestroyed())throw new Error('Agent service is unavailable.');
      const projectId=(input as Commands['project.export.file']['input'])?.projectId;
      if(typeof projectId!=='string'||projectId.length>256)throw new Error('Invalid Project export request.');
      const data=await service.invoke('project.export',{projectId});
      const result=await dialog.showSaveDialog(window,{title:'Save Project export',defaultPath:path.join(app.getPath('documents'),projectExportFilename(data.project.name)),filters:[{name:'Muster Project export',extensions:['json']}]});
      if(result.canceled||!result.filePath)return {saved:false};
      await writeProjectExportFile(result.filePath,JSON.stringify(data,null,2)+'\n');
      return {saved:true,fileName:path.basename(result.filePath),truncated:data.chats.truncated||data.tasks.truncated||data.decisions.truncated||data.activity.truncated};
    }
    if(command === 'clipboard.write'){
      const text=(input as {text?:unknown})?.text;
      if(typeof text!=='string'||text.length>2097152)throw new Error('Copy exceeds the 2 MB limit.');
      clipboard.writeText(text);return;
    }
    if(command === 'clipboard.writeImage'){
      const dataUrl=(input as {dataUrl?:unknown})?.dataUrl;
      const prefix='data:image/png;base64,';
      if(typeof dataUrl!=='string'||!dataUrl.startsWith(prefix)||dataUrl.length>32*1024*1024)throw new Error('Invalid image copy request.');
      const png=Buffer.from(dataUrl.slice(prefix.length),'base64');
      if(png.length<8||png.readUInt32BE(0)!==0x89504e47)throw new Error('The image is not a PNG.');
      await clipboard.write([new ClipboardItem({'image/png':new Blob([png],{type:'image/png'})})]);return;
    }
    if(command === 'musterServer.signInWindow'){
      const request=input as Commands['musterServer.signInWindow']['input'];
      if(!request||typeof request.baseUrl!=='string'||request.baseUrl.length>2048||(request.url!==undefined&&(typeof request.url!=='string'||request.url.length>8192)))throw new Error('Invalid sign-in request.');
      if(request.close){signInWindows.close(request.baseUrl);return {opened:false};}
      if (new URL(request.url ?? request.baseUrl).searchParams.has('cli_callback')) {
        const pending = await loaded.service.invoke('paperclip.signin.status', {});
        if (pending.phase !== 'waiting' || pending.approvalUrl !== request.url) throw new Error('This sign-in has ended.');
      }
      return signInWindows.open({url:request.url??request.baseUrl,baseUrl:request.baseUrl},window&&!window.isDestroyed()?window:undefined);
    }
    if(command === 'link.open'){
      const raw=(input as {url?:unknown})?.url;
      if(typeof raw!=='string'||raw.length>8192)throw new Error('Invalid link.');
      const url=new URL(raw);
      if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw new Error('Unsupported link.');
      await shell.openExternal(url.href);return;
    }
    if (command === 'folder.pick') {
      return pickFolder();
    }
    if (command === 'git.clone.pickDestination') {
      if (!window) return null;
      const suggested = (input as {suggested?: unknown})?.suggested;
      const result = await dialog.showOpenDialog(window, {title: 'Choose where to clone', message: 'The repository gets its own folder inside the one you choose.', properties: ['openDirectory', 'createDirectory'], buttonLabel: 'Choose', ...(typeof suggested === 'string' && suggested ? {defaultPath: suggested} : {})});
      return result.canceled || result.filePaths.length === 0 ? null : {path: result.filePaths[0]};
    }
    if (!service) throw new Error('Agent service is unavailable.');
    if (command === 'files.trash' || command === 'files.reveal') {
      const request = input as {folderId?:unknown;path?:unknown};
      if (!request || typeof request.folderId !== 'string' || typeof request.path !== 'string') throw new Error('Invalid file action.');
      const snapshot = await service.invoke('app.snapshot', undefined);
      const folder = snapshot.folders.find(item => item.id === request.folderId);
      if (!folder) throw new Error('Folder does not exist.');
      const relative = request.path;
      await fileOperation(folder.path, async () => {
        const absolute = await mutablePath(folder.path, relative, true);
        if (command === 'files.reveal') shell.showItemInFolder(absolute);
        else await shell.trashItem(absolute);
      });
      if (command === 'files.trash') onEvent({type:'workspaceChanged',folderId:folder.id});
      return;
    }
    if (command === 'paperclip.signin.signout' || command === 'paperclip.disconnect' || command === 'musterServer.disconnect' || command === 'musterServer.remove') {
      // Signing out clears BOTH the key (the runtime revokes it) and that server's sign-in window session (its partition). A command that
      // names a server (#803) clears that server's; otherwise the one that feeds Projects.
      const serverId = (input as {serverId?: unknown} | undefined)?.serverId;
      const before = typeof serverId === 'string'
        ? await service.invoke('musterServer.list', {}).then(list => { const s = list.servers.find(x => x.id === serverId); return s && s.state !== 'disconnected' ? {baseUrl: s.url} : null; }).catch(() => null)
        : await service.invoke('paperclip.config.get', {}).then(view => view.mode !== 'off' ? {baseUrl: view.baseUrl} : null).catch(() => null);
      const outcome = await desktopWork.invoke(command, input as Commands[typeof command]['input']);
      if (before) await signInWindows.clear(before.baseUrl).catch(() => undefined);
      return outcome;
    }
    const result = await desktopWork.invoke(command, input as Commands[typeof command]['input']);
    // UX-19: every settings command answers with the full values; keep the native appearance in step.
    if (command.startsWith('settings.')) syncNativeTheme(themeFromSettingsResult(result));
    return result;
  });

  const notice=(message:string)=>onEvent({type:'notice',message});
  const busy=(snapshot:Snapshot,id:string)=>{const chat=snapshot.chats.find(item=>item.id===id);return !!chat&&(chat.status==='running'||chat.status==='stopping'||!!snapshot.attention?.chats.some(item=>item.chatId===id));};
  async function confirmArchive(id:string):Promise<boolean>{
    if(!service||!window||window.isDestroyed())return true;
    const snapshot=await service.invoke('app.snapshot',undefined),chat=snapshot.chats.find(item=>item.id===id);
    if(!chat||chat.archived||!busy(snapshot,id))return true;
    const {response}=await dialog.showMessageBox(window,{type:'warning',buttons:['Archive','Cancel'],defaultId:0,cancelId:1,message:`Archive “${chat.title}” while it works?`,detail:`${ARCHIVE_RUNNING_WARNING} Stop the run first if you want it to end.`});
    return response===0;
  }
  async function runChatMenuCommand(id:string,command:ChatMenuCommand):Promise<Commands['chat.contextMenu']['output']>{
    if(!service||!window||window.isDestroyed())return null;
    const snapshot=await service.invoke('app.snapshot',undefined),chat=snapshot.chats.find(item=>item.id===id);
    if(!chat)throw new Error('Chat no longer exists.');
    const folder=chat.folderId?snapshot.folders.find(item=>item.id===chat.folderId):undefined;
    switch(command.kind){
      case 'renderer':return command.action;
      // Pin and archive go through the renderer so they get the same Undo notice as everywhere else (main's chat.update still confirms a running archive).
      case 'pin':return 'pin';
      case 'unread':await service.invoke('chat.markUnread',{id,unread:command.unread});return null;
      case 'archive':return 'archive';
      case 'delete':{
        const running=busy(snapshot,id);
        const {response}=await dialog.showMessageBox(window,{type:'warning',buttons:['Delete','Cancel'],defaultId:1,cancelId:1,message:`Permanently delete “${chat.title}”?`,
          detail:`${running?'It is still working; deleting stops the run first. ':''}Its messages, queued follow-ups and attached files are removed from ${device().lower}. Files in the folder are not touched. This cannot be undone.`});
        if(response!==0)return null;
        await service.invoke('chat.delete',{id,force:running});notice(`Deleted “${chat.title}”`);return null;
      }
      case 'project':await service.invoke('chat.update',{id,projectId:command.projectId});return null;
      case 'folder':await service.invoke('chat.update',{id,folderId:command.folderId});return null;
      case 'folder-pick':{const picked=await pickFolder();if(picked)await service.invoke('chat.update',{id,folderId:picked.id});return null;}
      case 'copy':{
        const text=command.what==='link'?`muster://chat/${encodeURIComponent(id)}`:command.what==='id'?id:command.what==='path'?folder?.path??'':(await service.invoke('chat.export',{id,format:'markdown'})).text;
        if(!text)return null;
        clipboard.writeText(text);
        notice(command.what==='link'?'Local chat link copied':command.what==='id'?'Chat ID copied':command.what==='path'?'Folder path copied':'Conversation copied as Markdown (secrets redacted)');return null;
      }
      case 'export':{
        const draft=await service.invoke('chat.export',{id,format:'markdown'});
        const result=await dialog.showSaveDialog(window,{title:'Export Conversation',defaultPath:path.join(app.getPath('documents'),draft.fileName),filters:[{name:'Markdown',extensions:['md']},{name:'Web page',extensions:['html']},{name:'JSON',extensions:['json']}]});
        if(result.canceled||!result.filePath)return null;
        const extension=path.extname(result.filePath).toLowerCase();
        const data=extension==='.json'?await service.invoke('chat.export',{id,format:'json'}):extension==='.html'||extension==='.htm'?await service.invoke('chat.export',{id,format:'html'}):draft;
        await writeProjectExportFile(result.filePath,data.text);
        notice(`Exported to ${path.basename(result.filePath)}${data.omitted.length?` · ${data.omitted.length} kind${data.omitted.length===1?'':'s'} of content left out (listed at the end)`:''}`);return null;
      }
      case 'pin-move':await service.invoke('chat.movePin',{id,direction:command.direction});return null;
      case 'snooze':await service.invoke('chat.snooze',{id,...(command.until?{until:command.until}:{}),...(command.untilActivity?{untilActivity:true}:{})});return null;
      case 'wake':await service.invoke('chat.wake',{id});return null;
      case 'reveal':if(folder&&!folder.missing){const error=await shell.openPath(folder.path);if(error)throw new Error(error);}return null;
      case 'open-in':if(folder&&!folder.missing)await service.invoke('files.openFolderWith',{folderId:folder.id,app:command.app});return null;
    }
  }
  async function runFolderMenuCommand(id:string,command:FolderMenuCommand):Promise<Commands['folder.contextMenu']['output']>{
    if(!service||!window||window.isDestroyed())return null;
    const snapshot=await service.invoke('app.snapshot',undefined),folder=snapshot.folders.find(item=>item.id===id);
    if(!folder)throw new Error('Folder no longer exists.');
    switch(command.kind){
      case 'renderer':return command.action;
      case 'reveal':shell.showItemInFolder(folder.path);return null;
      case 'move':await service.invoke('folder.move',{id,direction:command.direction});return null;
      case 'relink':{
        const result=await dialog.showOpenDialog(window,{title:`Relink ${folder.name}`,message:`Choose where “${folder.name}” lives now. Its chats, Projects and memory follow it.`,properties:['openDirectory'],buttonLabel:'Relink'});
        if(result.canceled||!result.filePaths[0])return null;
        const next=await service.invoke('folder.relink',{id,path:result.filePaths[0]});notice(`${next.name} now points to ${next.path}`);return null;
      }
      case 'remove':{
        const live=snapshot.chats.filter(chat=>chat.folderId===id&&!chat.archived).length;
        const {response}=await dialog.showMessageBox(window,{type:'warning',buttons:['Remove','Cancel'],defaultId:1,cancelId:1,message:`Remove “${folder.name}” from the sidebar?`,
          detail:`${live?`${live} chat${live===1?'':'s'} in this folder ${live===1?'is':'are'} archived; restore ${live===1?'it':'them'} and attach a folder to continue. `:''}Nothing on disk is deleted.`});
        if(response!==0)return null;
        await service.invoke('folder.remove',{id,archiveChats:true});notice(`Removed ${folder.name} from the sidebar`);return null;
      }
    }
  }

  async function pickFolder(): Promise<Commands['folder.pick']['output']> {
    if (!window || !service) return null;
    // DF-F1: start next to the folder added most recently (or in the home folder), not wherever macOS last was (~/Downloads).
    const last = (await service.invoke('app.snapshot', undefined)).folders.filter(folder => !folder.missing).at(-1);
    const result = await dialog.showOpenDialog(window, {
      title: 'Add Folder',
      properties: ['openDirectory', 'createDirectory'],
      buttonLabel: 'Add Folder',
      defaultPath: last ? path.dirname(last.path) : app.getPath('home'),
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return service.invoke('folder.add', { path: result.filePaths[0] });
  }

  // --- Menu ----------------------------------------------------------------
  const send = (event: AgentEvent) => window?.webContents.send('muster:event', event);
  // Menu intents go to the renderer, which owns selection and panes. A hidden
  // window (closed on macOS) comes back first so the action is visible.
  const sendMenuAction = (action: MenuAction): void => {
    if ((action === 'new-chat' || action === 'search-chats') && newOrganisationChat(action === 'search-chats')) return;
    if (!window || window.isDestroyed() || shutdownStarted) return;
    if (!window.isVisible()) { if (action === 'close-tab') return; if (window.isMinimized()) window.restore(); window.show(); }
    window.focus();
    window.webContents.send(MENU_CHANNEL, action);
  };
  // Three-finger trackpad swipe (macOS "Swipe between pages" set to three fingers): Back / Forward. Two-finger swipes are handled in the renderer.
  window?.on('swipe', (_event, direction) => { if (direction === 'left') sendMenuAction('back'); else if (direction === 'right') sendMenuAction('forward'); });
  ipcMain.on(MENU_CLOSE_CHANNEL, (event) => {
    if (!isTrustedSender(event.senderFrame, event.sender.id)) return;
    window?.close();
  });
  wireFrontend(window,{
    mode:'personal',
    authorization: async()=>({identity:userData}),
    snapshot: async()=>{
      const snapshot=await loaded.service.invoke('app.snapshot',undefined);
      const chats=snapshot.chats.filter(c=>!c.archived);
      const current=chats.find(c=>c.id===snapshot.activeChatId);
      const project=snapshot.projects.find(p=>p.id===current?.projectId&&!p.archived);
      const tasks=project?(await loaded.service.invoke('project.tasks.list',{projectId:project.id,limit:100})).items:[];
      return {mode:'personal',name:'Muster',workspace:project?.name||'Personal',
        chats:chats.map(c=>({id:c.id,title:c.title,updated:c.updatedAt})),
        tasks:tasks.map(t=>({id:t.id,title:t.title,status:t.status})),
        agents:chats.filter(c=>c.assistant).map(c=>({id:c.id,name:c.title}))};
    },
    openChat:openLinkedChat,
    newChat:async()=>sendMenuAction('new-chat'),
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate(buildMenuTemplate({
    frontend:openCustomFrontend,
    isMac,
    isPackaged: app.isPackaged,
    helpAvailable: false,
    send: sendMenuAction,
    openOrganisation: () => {
      void openEntry(userData,true).catch(()=>dialog.showErrorBox('Muster','Could not open the organisation window.'));
    },
    openHelp: () => {},
    // PER-10: the license bundle written by scripts/dependency-report.mjs ships beside the renderer.
    // The file manager cannot open a file inside app.asar, so this one is unpacked (electron-builder.yml asarUnpack).
    ...(existsSync(path.join(__dirname, '../renderer/THIRD-PARTY-LICENSES.txt')) ? { openLicenses: () => { void shell.openPath(unpackedPath(path.join(__dirname, '../renderer/THIRD-PARTY-LICENSES.txt'))); } } : {}),
    toggleDevTools: () => window?.webContents.toggleDevTools(),
    addFolder: () => {
      if(shutdownStarted)return;
      void pickFolder().then((folder) => {
        if (folder) send({ type: 'notice', message: `Added folder ${folder.name}` });
      }).catch((error: Error) => send({ type: 'notice', message: `Could not add folder: ${error.message}` }));
    },
    stopRun: () => {
      if (!service) return;
      void service.invoke('app.snapshot', undefined).then(async (snapshot) => {
        if (snapshot.activeChatId) await service!.invoke('chat.stop', { id: snapshot.activeChatId });
      }).catch((error: Error) => send({ type: 'notice', message: error.message }));
    },
  })));

  // --- Geometry persistence -------------------------------------------------
  const captureGeometry = (): WindowGeometry => {
    if (!window) return DEFAULT_GEOMETRY;
    const maximized = window.isMaximized();
    const bounds = maximized ? window.getNormalBounds() : window.getBounds();
    return { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height, maximized };
  };
  let saveTimer: NodeJS.Timeout | null = null;
  const scheduleSave = (): void => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void stateStore.save(captureGeometry()), 500);
  };
  window.on('resize', scheduleSave);
  window.on('move', scheduleSave);

  // --- Lifecycle: never silently cancel long-running work -------------------
  const quit = createQuitCoordinator({
    confirm: async () => {
      if(shutdownStarted)return true;
      const snapshot=await loaded.service.invoke('app.snapshot',undefined);
      const commands=computers.hasActiveWork()||snapshot.chats.some(chat=>processes.hasRunning(chat.id));
      return (runningChats===0&&!commands)||await confirmQuit({runs:runningChats,commands});
    },
    prepare: async () => {
      shutdownStarted=true;
      if (saveTimer) clearTimeout(saveTimer);
      if (window && !window.isDestroyed()) await stateStore.save(captureGeometry());
      if (service) {
        disposal ??= (async()=>{
          // A failing command/container cleanup must never skip provider cancellation.
          signInWindows.dispose();
          const outcomes=await Promise.allSettled([desktopWork.dispose(),loaded.service.dispose(quitCause?{cause:quitCause}:undefined)]);
          const failure=outcomes.find(result=>result.status==='rejected');
          if(failure?.status==='rejected')throw failure.reason;
        })().catch(error=>{disposal=undefined;throw error;});
        await withinDeadline(disposal, 5000);
        unregisterBrowserCaller();browserBridge.dispose();
        terminalTools.dispose(); backgroundTools.dispose();
        await withinDeadline(devices.dispose(), 3000).catch(()=>undefined);
        browserWorkspace.dispose();
        nativePreview.hide();
      }
    },
    exit: () => app.quit(),
    onAbort: () => { quitCause = undefined; updater.cancelInstall(); },
    onError: () => dialog.showErrorBox('Muster has not quit', 'Work could not finish stopping or saving yet. The app stayed open. Try Quit again shortly; do not assume background work has stopped.'),
  });
  window.on('close', (event) => {
    // On macOS closing the window keeps the app (and agent runs) alive.
    // Elsewhere close quits, so it gets the same confirmation as quit.
    if (quit.allowed) return;
    event.preventDefault();
    if (quit.pending) return;
    if (isMac) {
      if (saveTimer) clearTimeout(saveTimer);
      void stateStore.save(captureGeometry());
      window?.hide();
      return;
    }
    // Keep the window alive until geometry and runtime checkpointing finish.
    app.quit();
  });
  window.on('closed', () => {
    window = null;
  });

  app.removeListener('window-all-closed', handoff);
  app.on('window-all-closed', () => {
    if (!isMac) app.quit();
  });

  app.on('before-quit', (event) => {
    if (quit.allowed) return;
    event.preventDefault();
    void quit.request();
  });

  async function confirmQuit(work:{runs:number;commands:boolean}): Promise<boolean> {
    const prompt = quitPrompt(work);
    const opts = {type: 'warning' as const, buttons: prompt.buttons, defaultId: prompt.defaultId, cancelId: prompt.cancelId, message: prompt.message, detail: prompt.detail};
    const { response } = window && !window.isDestroyed()
      ? await dialog.showMessageBox(window, opts)
      : await dialog.showMessageBox(opts);
    const choice = quitChoice(prompt, response);
    if (choice === 'background') keepWorkingInBackground(work.runs);
    return choice === 'stop';
  }

  /** UX-25 "Keep Working in Background": no window in front, runs continue; the Dock icon (or a click on the
   *  notification) brings the window back. Off macOS the window minimizes, since there is no Dock to reopen from. */
  function keepWorkingInBackground(runs: number): void {
    if (window && !window.isDestroyed()) {
      if (saveTimer) clearTimeout(saveTimer);
      void stateStore.save(captureGeometry());
      if (isMac) window.hide(); else window.minimize();
    }
    if (isMac) app.hide();
    if (Notification.isSupported()) {
      const note = new Notification({title: 'Muster is still working', body: runs > 1 ? `${runs} runs continue in the background.` : runs === 1 ? 'Your run continues in the background.' : 'Background commands keep running.', silent: true});
      note.on('click', () => { if (window && !window.isDestroyed()) { window.show(); window.focus(); } });
      note.show();
    }
  }

  // --- Load renderer ---------------------------------------------------------
  if (!loaded.runtimeLoaded) {
    window.webContents.once('did-finish-load', () =>
      send({ type: 'notice', message: 'Agent runtime not built; UI is in shell-only mode.' }));
  }
  await window.loadFile(rendererEntry);
  if(pendingChatId)await openLinkedChat(pendingChatId);
  if(pendingTaskLink)openTaskLink(pendingTaskLink);
}

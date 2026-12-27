import {PhoneSettings} from './settings/PhoneSettings';
import {setSharingMask, sharingMasked} from '../sharingMask';
import {DeviceSettings} from './devices/DeviceSettings';
import React,{useEffect,useId,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {createPortal} from 'react-dom';
import {Info,Smartphone,Activity,ArrowLeft,ShieldCheck,Boxes,Link2,Brain,CalendarClock,Cpu,Download,HardDrive,Keyboard,MessageSquare,Palette,Puzzle,RotateCcw,Search,Server,SlidersHorizontal,Upload,X} from 'lucide-react';
import {AUTO_ARCHIVE_DAYS,CHAT_TEXT_SIZES,TERMINAL_SHELL_NAMES,TEXT_SIZES,type AccessibilityOverride,type ChatTextSize,type AppSettings,type SettingKey,type TerminalShellOption} from '../../shared/domains/settings-protocol';
import type {MemoryAutoRetain,MemoryConfigView} from '../../shared/domains/memory-protocol';
import type {DictationConfigInput,DictationConfigView} from '../../shared/domains/dictation-protocol';
import {DICTATION_SHORTCUT_LABEL} from '../dictation';
import {invoke} from '../bridge';
import {activeChat,closeSettings,notifyError,notifySuccess,openMemoryScreen,resetSettings,setFollowUpMode,setPluginView,setSetting,setSettingsSection,setSummaryHidden,type SettingsSection} from '../store';
import {setTerminalDock,subscribeTerminalDock,terminalDock} from '../processSummary';
import {checkForUpdates,installExplanation,installLabel,installsInPlace,installUpdate,setAutoCheckUpdates,updateSummary,useUpdateStatus} from '../updates';
import {copyText} from '../clipboard';
import {DEFAULT_DIFF_PREFERENCES,clearGlobalDiffPreferences,hasGlobalDiffPreferences,saveGlobalDiffPreferences,useDiffPreferences,type DiffPreferences} from '../diff-preferences';
import {useStoreSlice,useStoreSelector} from '../useStore';
import {restoreFocus} from '../focus';
import {ProvidersScreen} from './ProvidersScreen';
import {PluginsScreen} from './PluginsScreen';
import {MemorySettings} from './MemoryScreen';
import {DiagnosticsPanel} from './settings/DiagnosticsPanel';
import {StoragePanel} from './settings/StoragePanel';
import {BackupsPanel} from './settings/BackupsPanel';
import {OfficeRuntimePanel} from './settings/OfficeRuntimePanel';
import {ServerList} from './settings/ServerList';
import {ForgeAccounts} from './settings/ForgeAccounts';
import {ChromeSignIns} from './settings/ChromeSignIns';
import {DefaultModelPicker} from './settings/DefaultModelPicker';
import {SETTINGS_SECTIONS,filterSections} from './settings/sections';
import {ServerSettings} from './settings/ServerSettings';
import {isWebHost, isServerAdmin, serverBridge} from '../webHost.ts';
import {useServerAction} from './settings/serverAction';
import {MENU_SHORTCUTS,acceleratorKeys} from './settings/shortcuts';
import {openImportConversations} from './ImportConversations';
import {SetupChecklist} from './SetupGuide';
import {AutomationsScreen} from './AutomationsScreen';
import {ModelsPanel} from './settings/ModelsPanel';
import {EnvironmentsPanel} from './settings/EnvironmentsPanel';
import {FullAccessSkips} from './FullAccessConfirm';
import {recordProvenance,settingProvenance} from './settings/provenance';
import {ProvenanceTag} from './settings/ProvenanceTag';
import { device, deviceNoun } from '../../shared/device-noun.ts';
import {ThemeRows} from './settings/ThemePicker';
import './preferences-screen.css';

const ICONS:Record<SettingsSection,React.ReactNode>={phone:<Smartphone size={16}/>,general:<SlidersHorizontal size={15}/>,appearance:<Palette size={15}/>,chat:<MessageSquare size={15}/>,providers:<Server size={15}/>,models:<Cpu size={15}/>,memory:<Brain size={15}/>,plugins:<Puzzle size={15}/>,environments:<Boxes size={15}/>,automations:<CalendarClock size={15}/>,integrations:<Link2 size={15}/>,shortcuts:<Keyboard size={15}/>,server:<ShieldCheck size={15}/>,diagnostics:<Activity size={15}/>,storage:<HardDrive size={15}/>};
const MAC=typeof navigator!=='undefined'&&/Mac/.test(navigator.platform||navigator.userAgent||'');

const resetSetting=(key:SettingKey)=>{void invoke('settings.reset',{keys:[key]}).catch(cause=>notifyError(cause));};
function SettingProvenance({setting,title}:{setting:SettingKey;title:string}):React.ReactElement {
  const value=useStoreSelector(state=>state.settings[setting]);
  const provenance=settingProvenance(setting,{[setting]:value} as unknown as AppSettings);
  return <ProvenanceTag provenance={provenance} title={title} onReset={()=>resetSetting(setting)}/>;
}

function Row({title,description,scope,setting,children}:{title:string;description?:React.ReactNode;scope:string;setting?:SettingKey;children?:React.ReactNode}):React.ReactElement {
  const id=useId();
  const [details,showDetails]=useState(false);
  return <div className="preference-row" role="group" aria-labelledby={id}>
    <span className="preference-copy"><span className="pref-title-line"><strong id={id}>{title}</strong><button type="button" className="pref-info" aria-label={'Details for '+title} aria-expanded={details} onClick={()=>showDetails(!details)}><Info size={14}/></button></span>{description&&<span>{description}</span>}{details&&<span className="preference-scope">{scope}{setting&&<SettingProvenance setting={setting} title={title}/>}</span>}</span>
    {children&&<span className="preference-control">{children}</span>}
  </div>;
}

function Switch({label,checked,onChange}:{label:string;checked:boolean;onChange:(value:boolean)=>void}):React.ReactElement {
  return <button type="button" role="switch" className="preference-switch" aria-label={label} aria-checked={checked} onClick={()=>onChange(!checked)}><span/></button>;
}

function Segmented<T extends string|number>({label,value,options,onChange}:{label:string;value:T;options:ReadonlyArray<{value:T;label:string}>;onChange:(value:T)=>void}):React.ReactElement {
  const buttons=useRef<Array<HTMLButtonElement|null>>([]);
  const move=(event:React.KeyboardEvent,index:number)=>{
    const step=event.key==='ArrowRight'||event.key==='ArrowDown'?1:event.key==='ArrowLeft'||event.key==='ArrowUp'?-1:0;
    if(!step)return;
    event.preventDefault();
    const next=(index+step+options.length)%options.length;
    onChange(options[next]!.value);buttons.current[next]?.focus();
  };
  return <span className="preference-segmented" role="radiogroup" aria-label={label}>
    {options.map((option,index)=><button key={String(option.value)} ref={el=>{buttons.current[index]=el;}} type="button" role="radio" aria-checked={option.value===value} tabIndex={option.value===value?0:-1} onKeyDown={event=>move(event,index)} onClick={()=>onChange(option.value)}>{option.label}</button>)}
  </span>;
}

/** CR-18 Integrated terminal shell: login shell, an installed zsh/bash/fish, or a custom absolute path. Applies to new terminals. */
function TerminalShellPicker({value,onChange}:{value:string;onChange:(value:string)=>void}):React.ReactElement {
  const named=value==='system'||(TERMINAL_SHELL_NAMES as readonly string[]).includes(value);
  const [info,setInfo]=useState<{shells:TerminalShellOption[];selected:{file:string;fallback?:string}}|null>(null);
  const [editing,setEditing]=useState(!named);
  const [custom,setCustom]=useState(named?'':value);
  useEffect(()=>{let live=true;invoke('settings.terminalShells',{}).then(result=>{if(live)setInfo(result&&Array.isArray(result.shells)?result:{shells:[],selected:{file:''}});},()=>{if(live)setInfo({shells:[],selected:{file:''}});});return()=>{live=false;};},[value]);
  const options=[{value:'system',label:'Login shell'},...(info?.shells??[]).map(shell=>({value:shell.id as string,label:shell.label})),{value:'custom',label:'Custom…'}];
  const choice=editing?'custom':options.some(option=>option.value===value)?value:'system';
  const save=()=>{const path=custom.trim();if(path.startsWith('/'))onChange(path);};
  return <span className="terminal-shell-picker">
    <Segmented label="Integrated terminal shell" value={choice} options={options} onChange={next=>{if(next==='custom'){setEditing(true);return;}setEditing(false);onChange(next);}}/>
    {editing&&<span className="terminal-shell-custom"><input className="terminal-shell-path" aria-label="Custom shell path" placeholder="/usr/local/bin/nu" spellCheck={false} value={custom} onChange={event=>setCustom(event.target.value)} onKeyDown={event=>{if(event.key==='Enter')save();}}/><button type="button" className="settings-button secondary" disabled={!custom.trim().startsWith('/')||custom.trim()===value} onClick={save}>Use</button></span>}
    {info&&<span className="terminal-shell-note">{info.shells.length===0?'No shells available':info.selected.fallback??(info.selected.file?`New terminals run ${info.selected.file}`:'')}</span>}
  </span>;
}

const OVERRIDES:ReadonlyArray<{value:AccessibilityOverride;label:string}>=[{value:'system',label:'Match system'},{value:'reduce',label:'Always'}];
type Setter=<K extends SettingKey>(key:K,value:AppSettings[K])=>void;

function GeneralSection({settings,set}:{settings:AppSettings;set:Setter}):React.ReactElement {
  const [confirmReset,setConfirmReset]=useState(false);
  const dock=useSyncExternalStore(subscribeTerminalDock,terminalDock);
  const [busy,setBusy]=useState<'export'|'import'|null>(null);
  const [showSetup,setShowSetup]=useState(false);
  const [masked,setMasked]=useState(()=>sharingMasked(document));
  const exportFile=async():Promise<void>=>{setBusy('export');try{const {path}=await invoke('settings.export',{});if(path)notifySuccess(`Settings exported to ${path.split('/').pop()}`);}catch(cause){notifyError(cause,exportFile);}finally{setBusy(null);}};
  const importFile=async():Promise<void>=>{setBusy('import');try{const result=await invoke('settings.import',{});if(!result.cancelled)notifySuccess(`Imported ${result.applied.length} ${result.applied.length===1?'setting':'settings'}${result.ignored.length?` · ignored ${result.ignored.length} unknown`:''} · previous settings backed up`);}catch(cause){notifyError(cause);}finally{setBusy(null);}};
  return <>
    <h3 className="preference-group-title">Messages</h3>
    <div className="preference-group">
      <Row setting="general.defaultModel" title="Default model" scope="New chats · a Project can override this" description="Used for new chats unless the project chooses another model.">
        <DefaultModelPicker label="Default model" value={settings['general.defaultModel']} emptyLabel="Built-in default" onChange={value=>set('general.defaultModel',value)}/>
      </Row>
      <Row setting="general.sendKey" title="Send messages with" scope={device().title+" · message field"} description={settings['general.sendKey']==='enter'?'Enter sends. Shift+Enter starts a new line.':`${MAC?'⌘':'Ctrl+'}Enter sends (and steers a running turn). Enter starts a new line.`}>
        <Segmented label="Send messages with" value={settings['general.sendKey']} options={[{value:'enter',label:'Enter'},{value:'mod-enter',label:MAC?'⌘ Enter':'Ctrl+Enter'}]} onChange={value=>set('general.sendKey',value)}/>
      </Row>
      <Row setting="general.spellcheck" title="Check spelling" scope={device().title+" · text you type"} description="Underline misspelled words as you type.">
        <Switch label="Check spelling" checked={settings['general.spellcheck']} onChange={value=>set('general.spellcheck',value)}/>
      </Row>
    </div>
    <h3 className="preference-group-title">Screen sharing</h3>
    <div className="preference-group">
      <Row title="Mask sensitive text" scope="This window until reload" description="Covers common keys, email and IP addresses, and prices. Check before sharing: images, browser pages and copied text aren’t masked.">
        <Switch label="Mask sensitive text" checked={masked} onChange={value=>{setSharingMask(document,value);setMasked(value);}}/>
      </Row>
    </div>
    <h3 className="preference-group-title">Terminal</h3>
    <div className="preference-group">
      <Row title="Default terminal location" scope={device().title+" · all chats"} description={`Open the terminal with ${MAC?'⌘':'Ctrl+'}J.`}>
        <Segmented label="Default terminal location" value={dock.placement} options={[{value:'pane',label:'Right'},{value:'panel',label:'Bottom'}]} onChange={value=>setTerminalDock(value==='panel'?{placement:'panel'}:{placement:'pane',open:false})}/>
      </Row>
      <Row setting="terminal.shell" title="Integrated terminal shell" scope={device().title+" · new terminals"} description="New tabs use this shell when available.">
        <TerminalShellPicker value={settings['terminal.shell']} onChange={value=>set('terminal.shell',value)}/>
      </Row>
    </div>
    {!isWebHost()&&<>
      <h3 className="preference-group-title">Connected devices</h3>
      <div className="preference-group">
        <Row title="Mobile companion" scope="This computer" setting="integrations.phoneAccess" description={settings['integrations.phoneAccess']?'Turn off to disconnect all phones. Pairings are kept.':'Connect the Muster app on your phone. Each new device starts with read-only access.'}>
          {settings['integrations.phoneAccess']&&<button type="button" className="settings-button secondary" onClick={()=>setSettingsSection('phone')}>Manage</button>}
          <Switch label="Enable mobile companion" checked={!!settings['integrations.phoneAccess']} onChange={value=>set('integrations.phoneAccess',value)}/>
        </Row>
      </div>
    </>}
    <NotificationsGroup settings={settings} set={set}/>
    <h3 className="preference-group-title">Conversations</h3>
    <div className="preference-group">
      <Row setting="chats.resumeAfterLimit" title="Continue when a usage limit resets" scope="All chats · each chat can opt out" description="A run that stops on a provider usage limit shows Limited and continues by itself at the reset. Queued messages follow in order.">
        <Switch label="Continue when a usage limit resets" checked={settings['chats.resumeAfterLimit']} onChange={value=>set('chats.resumeAfterLimit',value)}/>
      </Row>
      <Row setting="chats.resumeAfterRestart" title="Continue interrupted chats after a restart" scope="All chats" description="Chats that were working when Muster closed continue after the next start. A chat waiting for your approval or answer is left for you.">
        <Switch label="Continue interrupted chats after a restart" checked={settings['chats.resumeAfterRestart']} onChange={value=>set('chats.resumeAfterRestart',value)}/>
      </Row>
      <Row setting="chats.fastByDefault" title="Use Fast when available" scope="All chats · off by default · each chat can change it" description="For models that offer faster processing, ask for it on every message. The model and reasoning stay the same. It can use more credits than standard speed, and it is used only when the selected account's credits cover it; otherwise the message runs at standard speed and says so.">
        <Switch label="Use Fast when available" checked={settings['chats.fastByDefault']} onChange={value=>set('chats.fastByDefault',value)}/>
      </Row>
      <Row title="Import conversations" scope="Codex CLI and desktop · Claude Code · ChatGPT export" description="Bring earlier sessions in as chats, matched to your folders by their working directory. The sources are only read; keys and tokens are redacted.">
        <button type="button" className="settings-button secondary" onClick={()=>openImportConversations()}><Download size={14}/>Import…</button>
      </Row>
    </div>
    <details className="settings-checklist" onToggle={event=>setShowSetup(event.currentTarget.open)}>
      <summary>Setup checklist<span>Models, folders and permissions</span></summary>
      {showSetup&&<SetupChecklist/>}
    </details>
    <h3 className="preference-group-title">Settings file</h3>
    <div className="preference-group">
      <Row title="Export settings" scope="Non-secret preferences only" description="Save these preferences as JSON to move them to another Mac. Sign-ins, API keys and memory are never included.">
        <button type="button" className="settings-button secondary" disabled={busy!==null} onClick={()=>void exportFile()}><Download size={14}/>{busy==='export'?'Exporting…':'Export…'}</button>
      </Row>
      <Row title="Import settings" scope="Replaces matching preferences" description="The file is validated first, and your current settings are backed up before anything changes.">
        <button type="button" className="settings-button secondary" disabled={busy!==null} onClick={()=>void importFile()}><Upload size={14}/>{busy==='import'?'Importing…':'Import…'}</button>
      </Row>
      <Row title="Reset to defaults" scope="General, Appearance and Chat" description="Providers, memory and plugins are not affected.">
        {confirmReset?<><button type="button" className="settings-button danger" onClick={()=>{setConfirmReset(false);void resetSettings();}}>Reset settings</button><button type="button" className="settings-button secondary" onClick={()=>setConfirmReset(false)}>Cancel</button></>
          :<button type="button" className="settings-button secondary" onClick={()=>setConfirmReset(true)}><RotateCcw size={14}/>Reset…</button>}
      </Row>
    </div>
    <UpdatesGroup/>
  </>;
}

const DEVICE = device().title;
/** The attention alert is a Dock badge and bounce on macOS, a taskbar flash on Windows, and a launcher badge on Linux (src/main/index.ts). */
const ATTENTION_COPY = () => { const p = device().platform; return p === 'darwin'
  ? { title: 'Badge the Dock for approvals and questions', description: 'Show the waiting count on the Dock icon and bounce it once when something new needs you.' }
  : p === 'win32'
    ? { title: 'Flash the taskbar for approvals and questions', description: 'Flash the Muster taskbar button once when something new needs you.' }
    : { title: 'Badge the app icon for approvals and questions', description: 'Show the waiting count on the app icon, where your desktop supports it, and flash the window once when something new needs you.' }; };
/** Self-update (src/main/app-updater.ts): version, status, a manual check, restart-to-update and the automatic toggle. */
function UpdatesGroup():React.ReactElement|null {
  const status=useUpdateStatus();
  const [busy,setBusy]=useState(false);
  if(!status)return null;
  const act=async(action:()=>Promise<unknown>):Promise<void>=>{setBusy(true);try{await action();}catch(cause){notifyError(cause);}finally{setBusy(false);}};
  // The main process knows how this copy was installed; older builds fall back to the browser's platform.
  const device=status.method?(status.method==='mac-bundle'?deviceNoun('darwin').title:'This computer'):DEVICE;
  const working=busy||status.phase==='checking'||status.phase==='downloading'||status.phase==='installing';
  return <>
    <h3 className="preference-group-title">Updates</h3>
    <div className="preference-group">
      <Row title={`Muster Agent ${status.current}`} scope={`${device} · ${status.channel} channel`} description={updateSummary(status)}>
        {status.phase==='available'&&!installsInPlace(status)
          ?<button type="button" className="settings-button" disabled={busy} onClick={()=>void act(installUpdate)}>{installLabel(status)}</button>
          :status.phase==='ready'
          ?<button type="button" className="settings-button" disabled={busy} onClick={()=>void act(installUpdate)}><RotateCcw size={14}/>{installLabel(status)}</button>
          :status.phase!=='disabled'&&<button type="button" className="settings-button secondary" disabled={working} onClick={()=>void act(checkForUpdates)}>{status.phase==='checking'?'Checking…':'Check for updates'}</button>}
      </Row>
      {status.manualCommand&&<Row title="Install from a terminal" scope={device} description={<code className="settings-path">{status.manualCommand}</code>}>
        <button type="button" className="settings-button secondary" onClick={()=>void act(()=>copyText(status.manualCommand!))}>Copy command</button>
      </Row>}
      {status.phase!=='disabled'&&<Row title="Check for updates automatically" scope={device} description={`Checks GitHub Releases shortly after launch, every hour and when you come back to the window. ${installExplanation(status)} Nothing installs until you choose to.`}>
        <Switch label="Check for updates automatically" checked={status.autoCheck} onChange={value=>void act(()=>setAutoCheckUpdates(value))}/>
      </Row>}
    </div>
  </>;
}

const MUTE_OPTIONS:ReadonlyArray<{hours:number;label:string}>=[{hours:1,label:'1 hour'},{hours:8,label:'8 hours'},{hours:24,label:'1 day'}];
/** AUT-05: monitoring notifications are configurable and can be muted for a while. */
function NotificationsGroup({settings,set}:{settings:AppSettings;set:Setter}):React.ReactElement {
  const until=settings['notifications.mutedUntil'],muted=until!==null&&Date.parse(until)>Date.now();
  const untilLabel=muted?new Date(until!).toLocaleString(undefined,{weekday:'short',hour:'numeric',minute:'2-digit'}):'';
  return <>
    <h3 className="preference-group-title">Notifications</h3>
    <div className="preference-group">
      <Row setting="notifications.runs" title="When a run finishes out of sight" scope={device().title+" · all chats and automations"} description="One notification per run that finishes or fails while Muster is in the background or you are in another chat. Clicking it opens the chat.">
        <Segmented label="When a run finishes out of sight" value={settings['notifications.runs']} options={[{value:'all',label:'Always'},{value:'failures',label:'Failures only'},{value:'off',label:'Never'}]} onChange={value=>set('notifications.runs',value)}/>
      </Row>
      <Row setting="notifications.attention" title={ATTENTION_COPY().title} scope={device().title+" · all chats"} description={ATTENTION_COPY().description}>
        <Switch label={ATTENTION_COPY().title} checked={settings['notifications.attention']} onChange={value=>set('notifications.attention',value)}/>
      </Row>
      <Row setting="notifications.mutedUntil" title="Mute notifications" scope={device().title+" · everything above and snooze reminders"} description={muted?`Muted until ${untilLabel}. Runs keep going; nothing is announced until then.`:'Silence every notification and attention alert for a while.'}>
        {muted?<button type="button" className="settings-button secondary" onClick={()=>set('notifications.mutedUntil',null)}>Unmute</button>
          :<span className="preference-segmented" role="group" aria-label="Mute for">{MUTE_OPTIONS.map(option=><button key={option.hours} type="button" onClick={()=>set('notifications.mutedUntil',new Date(Date.now()+option.hours*3_600_000).toISOString())}>{option.label}</button>)}</span>}
      </Row>
    </div>
  </>;
}

const DIFF_FONT_SIZES=[10,12,14,16,18] as const;
function DiffDefaultsSection():React.ReactElement {
  const prefs=useDiffPreferences();
  const set=<K extends keyof DiffPreferences>(key:K,value:DiffPreferences[K])=>saveGlobalDiffPreferences({...prefs,[key]:value});
  return <div className="preference-group">
    <Row title="Diff defaults" scope="New diffs · folders with their own settings keep them" description="Folders inherit these until you change a diff’s layout or options inside that folder.">
      <ProvenanceTag provenance={recordProvenance(hasGlobalDiffPreferences(),prefs,DEFAULT_DIFF_PREFERENCES)} title="Diff defaults" onReset={()=>clearGlobalDiffPreferences()}/>
    </Row>
    <Row title="Diff layout" scope="New diffs · a folder can override this" description="Side-by-side columns or a single unified stream of additions and removals.">
      <Segmented label="Diff layout" value={prefs.split?'split':'unified'} options={[{value:'unified',label:'Unified'},{value:'split',label:'Split'}]} onChange={value=>set('split',value==='split')}/>
    </Row>
    <Row title="Wrap long lines" scope="New diffs" description="Wrap code instead of scrolling horizontally.">
      <Switch label="Wrap long lines" checked={prefs.wrap} onChange={value=>set('wrap',value)}/>
    </Row>
    <Row title="Ignore whitespace" scope="New diffs" description="Hide changes that are only indentation or trailing whitespace.">
      <Switch label="Ignore whitespace" checked={prefs.ignoreWhitespace} onChange={value=>set('ignoreWhitespace',value)}/>
    </Row>
    <Row title="Inline diff length" scope="Conversation and diff tabs · a folder can override this" description="Full file shows every line of the edited file with the changes in place. Changes with context shows each change with a few lines around it and folds the rest into expandable “⋯ N unchanged lines” rows.">
      <Segmented label="Inline diff length" value={prefs.fullFile?'full':'context'} options={[{value:'full',label:'Full file'},{value:'context',label:'Changes with context'}]} onChange={value=>set('fullFile',value==='full')}/>
    </Row>
    <Row title="Diff text size" scope="New diffs" description="Font size for code in diff views.">
      <Segmented label="Diff text size" value={prefs.fontSize} options={DIFF_FONT_SIZES.map(size=>({value:size as number,label:String(size)}))} onChange={value=>set('fontSize',value)}/>
    </Row>
  </div>;
}

const RETAIN_OPTIONS:ReadonlyArray<{value:MemoryAutoRetain;label:string}>=[{value:'never',label:'Never'},{value:'ask',label:'Ask'},{value:'verified',label:'After runs'}];

const ENGINE_TITLE = 'Memory engine (Hindsight)';
const ENGINES = {auto: 'Automatic', local: 'Local only', hindsight: 'Remote engine', off: 'Off'};
type Engine = keyof typeof ENGINES;
type WorkspaceMemory = {projectId: string; name: string; restriction: 'local' | 'off' | null; effective: Engine; canManage: boolean};
type MemoryPreferences = {engine: Engine; locked: boolean; account: Engine | null; effective: Engine; workspaces?: WorkspaceMemory[]};

function ServerMemorySection(): React.ReactElement {
  const server = serverBridge();
  const [current, setCurrent] = useState<MemoryPreferences>();
  const [draft, setDraft] = useState<Pick<MemoryPreferences, 'engine' | 'locked'>>();
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [config, setConfig] = useState<MemoryConfigView>();
  const {busy, guarded} = useServerAction();
  const folderId = activeChat()?.folderId;
  const accept = (result: MemoryPreferences) => {
    setCurrent(result); setDraft({engine: result.engine, locked: result.locked}); setError('');
  };
  useEffect(() => {
    if (!server) return;
    let live = true;
    void server.ready.then(() => server.invoke<MemoryPreferences>('server.memory.get')).then(
      result => { if (live) accept(result); }, cause => { if (live) setError(String(cause)); });
    return () => { live = false; };
  }, [server]);
  if (!server) return <p role="alert">Server memory settings are unavailable.</p>;
  if (!current || !draft) return error ? <p role="alert" className="settings-error">{error}</p> : <p>Loading memory settings…</p>;
  const save = (command: 'server.memory.account' | 'server.memory.policy' | 'server.memory.workspace', input: Record<string, unknown>) => {
    void guarded(async () => {
      try { accept(await server.invoke<MemoryPreferences>(command, input)); }
      catch (cause) {
        // An administrator may have changed the policy while this page was open.
        try { accept(await server.invoke<MemoryPreferences>('server.memory.get')); } catch { /* keep the last confirmed values */ }
        setError(String(cause));
      }
    });
  };
  const options = Object.entries(ENGINES).map(([key, label]) => <option key={key} value={key}>{label}</option>);
  const changed = draft.engine !== current.engine || draft.locked !== current.locked;
  return <>
    <div className="preference-group">
      <Row title="Account memory" scope="Your account on this server" description={`Active: ${ENGINES[current.effective]}. ${current.locked ? 'Enforced by your organisation. Your saved choice will apply again when unlocked.' : `${ENGINE_TITLE} uses the configured service. Local only keeps notes on this server. Off stops saving and recall.`}`}>
        <select aria-label="Account memory engine" disabled={busy || current.locked} value={current.locked ? current.engine : current.account ?? ''}
          onChange={e => save('server.memory.account', {engine: e.target.value || null})}>
          <option value="">Default ({ENGINES[current.engine]})</option>{options}
        </select>
      </Row>
      {(current.workspaces ?? []).map(w => <Row key={w.projectId} title={w.name} scope="Private to you in this workspace"
        description={`Active: ${ENGINES[w.effective]}. ${w.restriction ? 'Restricted by this workspace.' : 'Follows the organisation default.'}`}>
        {w.canManage && <select aria-label={`${w.name} memory`} disabled={busy} value={w.restriction ?? ''}
          onChange={e => save('server.memory.workspace', {projectId: w.projectId, engine: e.target.value || null})}>
          <option value="">Default</option><option value="local">{ENGINES.local}</option><option value="off">{ENGINES.off}</option>
        </select>}
      </Row>)}
      <Row title="Memory" scope="Your account" description="Review, search, add and remove notes.">
        <button className="settings-button secondary" type="button" disabled={current.effective === 'off'} onClick={() => openMemoryScreen(folderId)}>Open Memory</button>
      </Row>
    </div>
    {isServerAdmin() && <>
      <h3 className="preference-group-title">Organisation memory</h3>
      <div className="preference-group">
        <Row title="Default engine" scope="Everyone on this server" description="Automatic uses the remote engine when configured and local memory otherwise.">
          <select aria-label="Organisation memory engine" value={draft.engine} disabled={busy} onChange={e => setDraft({...draft, engine: e.target.value as Engine})}>{options}</select>
        </Row>
        <Row title="Enforce for everyone" scope="All accounts, including admins" description="Override account choices without deleting them.">
          <button type="button" role="switch" className="preference-switch" aria-label="Enforce organisation memory policy" disabled={busy} aria-checked={draft.locked} onClick={() => setDraft({...draft, locked: !draft.locked})}><span/></button>
          <button type="button" className="settings-button secondary" disabled={busy || !changed} onClick={() => save('server.memory.policy', draft)}>Save policy</button>
        </Row>
        <Row title="Connection and run settings" scope="Server-wide" description="Endpoint, key, recall and saving rules for all accounts.">
          <button type="button" className="settings-button secondary" disabled={busy} onClick={() => void guarded(async () => {
            try { setConfig(await invoke('memory.config.get', {})); setEditing(true); setError(''); } catch (cause) { setError(String(cause)); }
          })}>Configure…</button>
        </Row>
        {editing && config && <MemorySettings config={config} folderId={folderId} onSaved={() => setEditing(false)} onClose={() => setEditing(false)}/>}
      </div>
    </>}
    {error && <p role="alert" className="settings-error">{error}</p>}
  </>;
}

// Surfaces the live Hindsight endpoint and auto-retain setting directly (not just a link out),
// same as every other section; 'Open Memory' remains for browsing and deleting records.
function MemorySection():React.ReactElement {
  const folderId=activeChat()?.folderId;
  const [config,setConfig]=useState<MemoryConfigView>();
  const [editing,setEditing]=useState(false);
  const saves=useRef(0);
  useEffect(()=>{let live=true;void invoke('memory.config.get',{}).then(result=>{if(live)setConfig(result);},()=>{});return ()=>{live=false;};},[]);
  const patch=(next:Pick<MemoryConfigView,'autoRecall'|'autoRetain'>)=>{
    if(!config)return;
    const merged={...config,...next};setConfig(merged);
    // Only the newest save may update the row, and a failed one re-reads the real settings rather than rolling back to a stale copy that would undo a later save.
    const mine=++saves.current;
    void invoke('memory.config.set',{endpoint:merged.endpoint,autoRecall:merged.autoRecall,autoRetain:merged.autoRetain}).then(result=>{if(mine===saves.current)setConfig(result);},cause=>{notifyError(cause);if(mine===saves.current)void invoke('memory.config.get',{}).then(setConfig,()=>setConfig(config));});
  };
  return <div className="preference-group">
    <Row title="Memory" scope={folderId?'This chat’s folder and your personal memory':'Your personal memory'} description="Review, search, add and remove what agents remember.">
      <button type="button" className="settings-button secondary" onClick={()=>openMemoryScreen(folderId)}>Open Memory</button>
    </Row>
    <Row title={ENGINE_TITLE} scope={device().title+" · all chats"} description={config?config.endpoint||(config.source==='environment'?'Using HINDSIGHT_API_URL from the environment':'Not configured — local memory only'):'Loading…'}>
      <button type="button" className="settings-button secondary" disabled={!config} onClick={()=>setEditing(true)}>{config?.endpoint?'Edit…':'Configure…'}</button>
    </Row>
    {config&&<Row title="Use memory in agent runs" scope={device().title+" · all chats"} description="Add relevant notes from this chat’s scope as context before each run.">
      <Switch label="Use memory in agent runs" checked={config.autoRecall} onChange={value=>patch({autoRecall:value,autoRetain:config.autoRetain})}/>
    </Row>}
    {config&&<Row title="After a run completes" scope={device().title+" · all chats"} description="Whether new memories are saved automatically once a run finishes.">
      <Segmented label="After a run completes" value={config.autoRetain} options={RETAIN_OPTIONS} onChange={value=>patch({autoRecall:config.autoRecall,autoRetain:value})}/>
    </Row>}
    {editing&&config&&<MemorySettings config={config} folderId={folderId} onSaved={result=>{setConfig(result);setEditing(false);}} onClose={()=>setEditing(false)}/>}
  </div>;
}

/** #840 Dictation: which service turns the composer's recordings into text. Only a cloud choice sends audio anywhere. */
function DictationSection():React.ReactElement {
  const [config,setConfig]=useState<DictationConfigView>();
  const [endpoint,setEndpoint]=useState('');
  const [model,setModel]=useState('');
  const [key,setKey]=useState('');
  const [busy,setBusy]=useState(false);
  const providers=useStoreSelector(state=>state.providers);
  const connections=(('value' in providers?providers.value:undefined)??[]).filter(provider=>provider.custom&&provider.endpoint);
  const adopt=(view:DictationConfigView)=>{setConfig(view);setEndpoint(view.cloud.endpoint);setModel(view.cloud.model);};
  useEffect(()=>{let live=true;void invoke('dictation.config.get',{}).then(view=>{if(live&&view)adopt(view);},()=>{});return()=>{live=false;};},[]);
  const save=async(input:DictationConfigInput):Promise<boolean>=>{
    setBusy(true);
    try{adopt(await invoke('dictation.config.set',input));return true;}catch(cause){notifyError(cause);return false;}finally{setBusy(false);}
  };
  if(!config)return <Row title="Dictation" scope={device().title+" · every composer"} description="Loading…"/>;
  const available=config.backends.filter(entry=>entry.available),later=config.backends.filter(entry=>!entry.available);
  const ownEndpoint=!config.cloud.connectionId;
  return <>
    <Row title="Dictation" scope={device().title+" · every composer"} description={<>Speak a message into the composer: click the mic, or hold {DICTATION_SHORTCUT_LABEL()} to talk and release to transcribe. Esc cancels. Audio leaves this computer only when you choose a cloud service, and nothing is kept after the words are in the composer.{later.length?` ${later.map(entry=>entry.reason).join(' ')}`:''}</>}>
      <Segmented label="Dictation" value={available.some(entry=>entry.id===config.backend)?config.backend:'off'} options={available.map(entry=>({value:entry.id,label:entry.label}))} onChange={value=>void save({backend:value})}/>
    </Row>
    {config.backend==='cloud'&&<Row title="Transcription service" scope={device().title+" · sent only while transcribing"} description={config.ready?'An OpenAI-compatible speech-to-text endpoint (/audio/transcriptions) with your own key.':config.reason}>
      <span className="dictation-settings">
        <select aria-label="Transcription service" value={config.cloud.connectionId??''} disabled={busy} onChange={event=>void save({connectionId:event.target.value||null})}>
          <option value="">Endpoint and key below</option>
          {connections.map(provider=><option key={provider.id} value={provider.id}>{provider.name} ({provider.endpoint})</option>)}
        </select>
        {ownEndpoint&&<input type="url" aria-label="Transcription endpoint" placeholder="https://…/v1" spellCheck={false} value={endpoint} disabled={busy} onChange={event=>setEndpoint(event.target.value)}/>}
        <input type="text" aria-label="Transcription model" placeholder="whisper-1" spellCheck={false} value={model} disabled={busy} onChange={event=>setModel(event.target.value)}/>
        {ownEndpoint&&<input aria-label="Transcription API key" type="password" autoComplete="off" spellCheck={false} placeholder={config.cloud.keyStored?'Paste a new key to replace the saved one':'API key'} value={key} disabled={busy} onChange={event=>setKey(event.target.value)}/>}
        <span className="dictation-settings-actions">
          <button type="button" className="settings-button" disabled={busy} onClick={()=>void save({model:model.trim(),...(ownEndpoint?{endpoint:endpoint.trim(),...(key.trim()?{apiKey:key.trim()}:{})}:{})}).then(ok=>{if(ok)setKey('');})}>Save</button>
          {ownEndpoint&&config.cloud.keyStored&&<button type="button" className="settings-button secondary" disabled={busy} onClick={()=>void save({apiKey:null})}>Remove key</button>}
          {ownEndpoint&&<span className="settings-muted">{config.cloud.keyStored?'Key saved, encrypted on this computer':config.cloud.secureStorage?'No key saved':'Secure storage is unavailable, so a key cannot be saved'}</span>}
        </span>
      </span>
    </Row>}
  </>;
}

function ShortcutsSection():React.ReactElement {
  return <table className="settings-table shortcuts-table">
    <thead><tr><th scope="col">Action</th><th scope="col">Menu</th><th scope="col" className="numeric">Shortcut</th></tr></thead>
    <tbody>{MENU_SHORTCUTS.map(shortcut=><tr key={shortcut.label}><td>{shortcut.label}</td><td className="settings-muted">{shortcut.group}</td><td className="numeric"><span className="shortcut-keys">{acceleratorKeys(shortcut.accelerator,MAC).map((key,index)=><kbd key={index}>{key}</kbd>)}</span></td></tr>)}</tbody>
  </table>;
}

const PHONE={id:'phone' as const,label:'Phone',description:'Connect the mobile app and manage what each device can do.',keywords:'mobile app pairing pair qr code relay iphone android revoke'};
export function PreferencesScreen():React.ReactElement {
  const state=useStoreSlice('settings','settingsSection','summaryHidden','followUpMode','snapshot'),back=useRef<HTMLButtonElement>(null),launcher=useRef<Element|null>(null),search=useRef<HTMLInputElement>(null);
  const [query,setQuery]=useState('');
  const phoneAccess=!isWebHost()&&state.settings['integrations.phoneAccess']===true;
  const hostedEmployee=isWebHost()&&!isServerAdmin();
  const available=(id:string)=>!(isWebHost()&&id==='plugins')&&!(hostedEmployee&&['providers','models'].includes(id));
  const sections=useMemo(()=>{
    const entries=filterSections(query,undefined,{'integrations.phoneAccess':phoneAccess});
    if(phoneAccess&&filterSections(query,[PHONE]).length)entries.splice(Math.max(0,entries.findIndex(e=>e.id==='integrations')),0,PHONE);
    return entries.filter(entry=>available(entry.id));
  },[query,phoneAccess,hostedEmployee]);
  const section=!available(state.settingsSection)?'server':state.settingsSection==='phone'&&!phoneAccess?'general':state.settingsSection;
  const current=section==='phone'?PHONE:SETTINGS_SECTIONS.find(entry=>entry.id===section)??SETTINGS_SECTIONS[0]!;
  useEffect(()=>{launcher.current=document.activeElement;back.current?.focus();},[]);
  // Search follows the best match so the page always shows something the query describes.
  useEffect(()=>{if(query&&sections.length&&!sections.some(entry=>entry.id===section))setSettingsSection(sections[0]!.id);},[query,sections,section]);
  useEffect(()=>{if(section==='plugins')setPluginView('plugins');},[section]);
  const leave=()=>{closeSettings();restoreFocus(launcher.current);};
  const set:Setter=(key,value)=>{void setSetting(key,value);};
  const navKey=(event:React.KeyboardEvent<HTMLButtonElement>,index:number)=>{
    const step=event.key==='ArrowDown'?1:event.key==='ArrowUp'?-1:0;
    if(!step)return;
    event.preventDefault();
    const next=sections[(index+step+sections.length)%sections.length];
    if(next){setSettingsSection(next.id);(event.currentTarget.parentElement?.querySelector(`[data-section="${next.id}"]`) as HTMLElement|null)?.focus();}
  };
  const embedded=section==='providers'||section==='plugins'||section==='automations';
  const settings=state.settings;
  const focusable=sections.some(entry=>entry.id===section)?section:sections[0]?.id;
  // Settings owns the app sidebar while open (one sidebar, Codex): its nav portals into App's slot; inline only when no slot (tests).
  const [slot,setSlot]=useState<HTMLElement|null>(null);
  useLayoutEffect(()=>{setSlot(document.getElementById('settings-sidebar-slot'));},[]);
  const groupName=(id:string)=>['general','appearance','chat'].includes(id)?'Preferences':['providers','models','memory','plugins'].includes(id)?'Models & tools':['environments','automations','phone','integrations'].includes(id)?'Workspace':'System';
  const settingsNav=(
      <nav className="settings-nav" aria-label="Settings sections">
        <label className="settings-search"><Search size={13} aria-hidden="true"/><input ref={search} type="search" placeholder="Search settings" aria-label="Search settings" value={query} spellCheck={false} autoComplete="off" onChange={event=>setQuery(event.target.value)} onKeyDown={event=>{if(event.key==='Escape'&&query){event.preventDefault();event.stopPropagation();setQuery('');}}}/>{query&&<button type="button" className="icon-button" aria-label="Clear search" onClick={()=>{setQuery('');search.current?.focus();}}><X size={12}/></button>}</label>
        <div className="settings-nav-list">
          {sections.map((entry,index)=><React.Fragment key={entry.id}>
            {(!index||groupName(sections[index-1]!.id)!==groupName(entry.id))&&<h2 className="settings-nav-group">{groupName(entry.id)}</h2>}
            <button type="button" data-section={entry.id} className="settings-nav-item" aria-current={entry.id===section?'page':undefined} tabIndex={entry.id===focusable?0:-1} onKeyDown={event=>navKey(event,index)} onClick={()=>setSettingsSection(entry.id)}>{ICONS[entry.id]}<span>{entry.label}</span></button></React.Fragment>)}
          {!sections.length&&<p className="settings-nav-empty" role="status">No settings match “{query}”.</p>}
        </div>
      </nav>
  );
  return <section className="settings-screen" aria-label="App settings" onKeyDown={event=>{
    // Embedded Providers owns Escape on window: it closes its Add form first, then leaves.
    if(event.key==='Escape'&&!event.defaultPrevented&&section!=='providers'){event.preventDefault();leave();}
  }}>
    <header className="settings-topbar">{!slot&&<button ref={back} type="button" className="settings-back" onClick={leave}><ArrowLeft size={15}/>Back to app</button>}<span>Settings</span>
        <select className="prefs-jump" aria-label="Settings section" value={section} onChange={e=>{setQuery('');setSettingsSection(e.target.value as SettingsSection);}}>
          {sections.map(entry=><option key={entry.id} value={entry.id}>{entry.label}</option>)}
        </select></header>
    {slot&&createPortal(<div className="settings-sidebar-inner"><button ref={back} type="button" className="settings-back settings-sidebar-back" onClick={leave}><ArrowLeft size={15}/>Back to app</button>{settingsNav}</div>,slot)}
    <div className="settings-shell">
      {!slot&&settingsNav}
      <div className="settings-pane" data-section={section}>
        {embedded?<div className={`settings-embed settings-embed-${section}`} key={section}>{section==='providers'?<ProvidersScreen/>:section==='automations'?<AutomationsScreen/>:<PluginsScreen/>}</div>
        :<div className="settings-scroll" key={section}><div className="settings-content">
          <div className="settings-title"><div><h1>{current.label}</h1>{section!=='general'&&<p>{current.description}</p>}</div></div>
          {section==='phone'&&phoneAccess&&<PhoneSettings/>}
          {section==='general'&&<GeneralSection settings={settings} set={set}/>}
          {section==='appearance'&&<div className="preference-group">
            <Row setting="appearance.theme" title="Theme" scope={device().title+" · whole window"} description={`System follows your ${device().os} appearance and switches with it.`}>
              <Segmented label="Theme" value={settings['appearance.theme']} options={[{value:'system',label:'System'},{value:'dark',label:'Dark'},{value:'light',label:'Light'}]} onChange={value=>set('appearance.theme',value)}/>
            </Row>
            <ThemeRows settings={settings} set={set}/>
            <Row setting="appearance.textSize" title="Text size" scope={device().title+" · whole window"} description={`Scales text and controls. ${MAC?'⌘+ and ⌘−':'Ctrl++ and Ctrl+−'} adjust it until the window reloads.`}>
              <Segmented label="Text size" value={settings['appearance.textSize']} options={TEXT_SIZES.map(size=>({value:size as number,label:`${size}%`}))} onChange={value=>set('appearance.textSize',value)}/>
            </Row>
            <Row setting="appearance.chatTextSize" title="Chat text size" scope={device().title+" · replies in every chat"} description="The size of the agent’s replies. The rest of the window follows Text size.">
              <Segmented label="Chat text size" value={settings['appearance.chatTextSize']} options={CHAT_TEXT_SIZES.map(size=>({value:size as number,label:`${size}px`}))} onChange={value=>set('appearance.chatTextSize',value as ChatTextSize)}/>
            </Row>
            <Row setting="appearance.reducedMotion" title="Reduce motion" scope={device().title+" · overrides the system"} description="Turn off slide and fade animations, including panel transitions.">
              <Segmented label="Reduce motion" value={settings['appearance.reducedMotion']} options={OVERRIDES} onChange={value=>set('appearance.reducedMotion',value)}/>
            </Row>
            <Row setting="appearance.reducedTransparency" title="Reduce transparency" scope={device().title+" · overrides the system"} description="Use solid backgrounds instead of blurred, see-through surfaces.">
              <Segmented label="Reduce transparency" value={settings['appearance.reducedTransparency']} options={OVERRIDES} onChange={value=>set('appearance.reducedTransparency',value)}/>
            </Row>
            <Row title="Show summary card" scope={device().title+" · all chats"} description="Show the floating card that tracks the current turn’s progress and files changed.">
              <Switch label="Show summary card" checked={!state.summaryHidden} onChange={value=>setSummaryHidden(!value)}/>
            </Row>
          </div>}
          {section==='chat'&&<>
            <div className="preference-group">
              <Row title="Enter while running" scope={device().title+" · while a chat runs"} description={`Steer sends your message into the current run so the agent adjusts and keeps going; Queue holds it until the run ends. Press ${MAC?'⌘':'Ctrl+'}Enter to do the opposite for one message.`}>
                <Segmented label="Enter while running" value={state.followUpMode} options={[{value:'steer',label:'Steer'},{value:'queue',label:'Queue'}]} onChange={setFollowUpMode}/>
              </Row>
              <Row setting="chat.responseStyle" title="Response style" scope="New runs · Codex-based models" description={settings['chat.responseStyle']==='pragmatic'?'Short, direct answers that stick to the result.':settings['chat.responseStyle']==='friendly'?'Explains what it did and why, in a warmer tone.':'Uses the personality set in your Codex config, otherwise Friendly.'}>
                <Segmented label="Response style" value={settings['chat.responseStyle']} options={[{value:'auto',label:'Automatic'},{value:'friendly',label:'Friendly'},{value:'pragmatic',label:'Pragmatic'}]} onChange={value=>set('chat.responseStyle',value)}/>
              </Row>
              <Row setting="chat.suggestFollowUps" title="Suggest a follow-up" scope="All chats · off by default" description={`After a turn, offer one short next prompt in the empty message field: Tab or click puts it there, ${MAC?'⌘':'Ctrl+'}click sends it. Claude Code chats use Claude Code’s own suggestion; chats on an API or gateway route ask the same model once (a few hundred tokens). Either way it is one small extra request per turn on your plan or bill. Codex chats offer none.`}>
                <Switch label="Suggest a follow-up" checked={settings['chat.suggestFollowUps']} onChange={value=>set('chat.suggestFollowUps',value)}/>
              </Row>
              <Row setting="chat.inlineDiffs" title="Show file diffs inline" scope="All chats" description="Show syntax-coloured code additions and removals in the conversation. The files-changed pill and the Changes tab stay available either way.">
                <Switch label="Show file diffs inline" checked={settings['chat.inlineDiffs']} onChange={value=>set('chat.inlineDiffs',value)}/>
              </Row>
              <Row setting="chat.mathRendering" title="Typeset maths in replies" scope="All chats" description="Show $…$, $$…$$, \(…\) and \[…\] in replies as formulas. Copying a formula copies its TeX either way.">
                <Switch label="Typeset maths in replies" checked={settings['chat.mathRendering']} onChange={value=>set('chat.mathRendering',value)}/>
              </Row>
              <Row setting="chats.autoArchiveDays" title="Archive idle chats" scope="All chats · off by default" description="Archive chats with no activity for this long. Pinned, snoozed, unread and working chats, and chats waiting for your input, are never archived. Archived chats stay searchable and can be restored.">
                <Segmented label="Archive idle chats after" value={settings['chats.autoArchiveDays']} options={AUTO_ARCHIVE_DAYS.map(days=>({value:days,label:days===0?'Never':`${days} days`}))} onChange={value=>set('chats.autoArchiveDays',value)}/>
              </Row>
              <DictationSection/>
              <Row title="Full access confirmation" scope={device().title+" · per folder"} description="Folders where you chose “Don’t ask again” skip the Turn on Full Access? confirmation. Ask again restores it.">
                <FullAccessSkips folders={state.snapshot?.folders??[]}/>
              </Row>
            </div>
            <h3 className="preference-group-title">Diff view defaults</h3>
            <DiffDefaultsSection/>
          </>}
          {section==='models'&&<ModelsPanel/>}
          {section==='environments'&&<EnvironmentsPanel/>}
          {section==='memory'&&(isWebHost()?<ServerMemorySection/>:<MemorySection/>)}
          {section==='shortcuts'&&<ShortcutsSection/>}
          {section==='diagnostics'&&<DiagnosticsPanel/>}
          {section==='storage'&&<><StoragePanel/><BackupsPanel/><OfficeRuntimePanel/></>}
          {section==='integrations'&&<><h3 className="preference-group-title">Muster Server</h3><p className="project-edit-hint ws-settings-hint">Connect your team’s server (Muster Server or Multica) and its orgs and projects appear under Projects, with their tasks as chats. Its agents join the Roster, its runs the Ledger, and anything that needs you lands in the Inbox. Optional, and off until you connect. Connect as many servers as you work with: each is listed with its own status.</p><ServerList signInAvailable={!isWebHost()}/><details className="ws-settings-hint paperclip-writes" aria-label="What Muster does on your connected server"><summary>What Muster does on your connected server</summary><p className="project-edit-hint"><strong>Importing only reads.</strong> Muster fetches projects, tasks, comments, agents and runs with read requests and changes nothing on the server.</p><p className="project-edit-hint"><strong>A connected server is written to only when you press something.</strong> From one of its tasks or agents you can: comment, change a task&apos;s status, priority or assignee, create a task, answer a question or approve, reject or ask for changes on a decision, pause or resume one agent (or all of them: confirmed first), and cancel a run. Each of those is sent to your server as you, with your own sign-in, and is visible there. Work locally, Hand back and Release do the same: they set the status and assignee and post comments, a work-log document and cost entries to the task as you, each labelled “via Muster”. If the server is out of reach they wait in a queue on {device().lower} and are sent, in order, when it is back; if the task changed meanwhile you choose what to send. Muster never writes on its own initiative, and your agents here do not act on the server.</p></details><h3 className="preference-group-title">Git hosts</h3><p className="project-edit-hint ws-settings-hint">Pull requests, merge requests and CI work on GitHub (through the gh CLI), GitLab and Bitbucket Cloud. Sign in to GitLab with glab, or save a token for its host here; Bitbucket needs a username and app password, or an access token.</p><ForgeAccounts/>{!isWebHost()&&device().platform==='darwin'&&<><h3 className="preference-group-title">Browser sign-ins</h3><p className="project-edit-hint ws-settings-hint">Start the in-app browser signed in to what you already use in Chrome.</p><ChromeSignIns/></>}<DeviceSettings/>{!isWebHost()&&settings['integrations.phoneAccess']===true&&<PhoneSettings/>}</>}
          {section==='server'&&<ServerSettings/>}
        </div></div>}
      </div>
    </div>
  </section>;
}

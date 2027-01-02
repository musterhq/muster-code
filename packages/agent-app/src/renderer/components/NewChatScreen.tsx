import {usePastedKeys} from './PastedKeys';
import {ArrowUp,Brain,Check,ChevronDown,CircleAlert,Cpu,FolderKanban,FolderOpen,Goal as GoalGlyph,Layers,Lightbulb,LoaderCircle,MessageCircle,Mic,PenLine,Plus,Search,SquareTerminal} from 'lucide-react';
import {Menu} from '@base-ui/react/menu';
import React,{useEffect,useLayoutEffect,useRef,useState} from 'react';
import type {ComputerCaptureSource} from '../../shared/domains/computer-protocol';
import type {McpServer} from '../../shared/domains/mcp-protocol';
import {type FileEntry,type PluginEntry,type Project,type ReasoningEffort,type SkillEntry} from '../../shared/protocol';
import {invoke,subscribe} from '../bridge';
import {resolveTarget,targetOptions,type TargetOption} from '../chatNavigation';
import {readFileBase64,stageAttachment} from '../composerBridge';
import {focusComposer} from '../focus';
import {closeNewChat,getNewChatDraft,setNewChatTarget,setNewChatText,submitNewChat,unusedChatIn,useNewChatDraft} from '../newChatDraft';
import {loadPlugins,loadProviders,loadSkills,notifyError,notifySuccess,openAppSettings,openPluginsScreen,selectChat,sendMessage,setComposerDraft,type SendExtras} from '../store';
import {useStore} from '../useStore';
import {AttachmentStrip,type ComposerAttachment} from './AttachmentStrip';
import {baseFileName,buildAddRows,buildMentionRows,buildSlashRows,ComposerMenuList,connectorEntries,firstRow,nextRow,pluginLabel,skillLabel,skillUsable,type MenuRow} from './ComposerMenu';
import {ChipMirror} from './ComposerTokens';
import {ALT_ENTER,MOD_ENTER,agentRows,mentionProjectFor,projectAgentRows,seedChatEffort,sendToNamedAgents,taggedNamedAgents,taggedRecipients,useClaudeAgents,useMentionEntries,useNamedAgents,useProjectAgents,type NamedAgent} from './Composer';
import type {ProjectMember} from '../../shared/domains/project-team-protocol';
import {CaptureSourcePicker,type CaptureResult} from './CaptureSourcePicker';
import {accessibilityAttachment} from '../captureRegion';
import {accessOptions,FullAccessConfirm} from './FullAccessConfirm';
import {autoApprovalSupported} from '../../shared/provider-lanes';
import {attachmentKey,attachmentName,imageBlindModel,imageBlindWarning,chipPayload,chipToken,skillToken,COMPOSER_COMMANDS,EFFORT_LABELS,findTokenRanges,formatBytes,insertToken,MAX_ATTACHMENT_BYTES,MAX_ATTACHMENTS,readFolderAccess,readMentionQuery,readSlashQuery,saveFolderAccess,setFullAccessSkip,slashScore,slashStartsInput,skipsFullAccessConfirm,SKILL_RECORDER_PROMPT,type ComposerAccess,type ComposerChip,type ComposerCommandId} from './composerMenus';
import {ModelPicker} from './ModelPicker';
import {isWebHost} from '../webHost';
import {useModelControlsVisible} from '../teamPolicy';
import {ProviderUsageWarning} from './ProviderUsage';
import {ProjectPicker} from './ProjectPicker';
import {openImportConversations} from './ImportConversations';
import {SKETCH_FILE_NAME,SketchPad,type SketchStroke} from './SketchPad';
import './composer.css';
import './sidebar-disclosure.css';
import './new-chat.css';
import './goal-strip.css';
import {sendWithCheckoutGuard} from './ParallelRunGuard';
import {ConnectModelPrompt,useNoProvider} from './SetupGuide';
import {WelcomeChecklist} from './WelcomeChecklist';
import {Tip} from './Tooltip';
import {MenuPopup} from './AppMenu';
import {firstReadyModel} from '../../shared/domains/settings-protocol';
import {newChatDefault,readModelPick,rememberModelPick,usableModelPick} from '../lastModelPick';
import {GOAL_MAX_TEXT} from '../../shared/domains/goals-protocol';
import {DICTATION_SHORTCUT_LABEL,useDictation} from '../dictation';

const KIND_ICON={none:MessageCircle,folder:FolderOpen,project:Layers} as const;
/** Same access options (and Full-access confirmation) an in-chat Composer uses, so the toolbars match. */
const MENU_LIMIT=8;
/** Last-resort mirror of runtime/provider.ts's MODEL/providerId, used only until (or if) `chat.defaults` answers. */
/** The `/` commands that make sense before a chat exists (mirrors Composer's COMMAND_ICONS, not exported there). */
const COMMAND_ICONS:Partial<Record<ComposerCommandId,typeof Lightbulb>>={plan:Lightbulb,goal:GoalGlyph,project:FolderKanban,sketch:PenLine,model:Cpu,reasoning:Brain,access:CircleAlert};
/** Small duplicates of Composer's own pure row helpers (not exported there) so the draft's / and @ menus match. */

function TargetMenu({current,options,variant}:{current:TargetOption;options:TargetOption[];variant:'title'|'chip'}):React.ReactElement {
  const Icon=KIND_ICON[current.kind];
  const groups=[['','none'],['Folders','folder'],['Projects','project']] as const;
  // F4: controlled, so choosing a target always closes the picker (Base UI radio items stay open by default).
  const [open,setOpen]=useState(false);
  return <Menu.Root open={open} onOpenChange={setOpen}>
    <Menu.Trigger className={variant==='title'?'new-chat-target-title':'new-chat-target-chip'} aria-label={`Start in: ${current.label}`} title={current.detail?`${current.label} · ${current.detail}`:current.label}>
      {variant==='chip'&&<Icon size={13} aria-hidden="true"/>}<span>{current.label}</span>{variant==='chip'&&<ChevronDown size={12} aria-hidden="true"/>}
    </Menu.Trigger>
    <Menu.Portal><Menu.Positioner side={variant==='title'?'bottom':'top'} align="center" sideOffset={6} className="chat-menu-positioner"><Menu.Popup className="ui-menu chat-menu new-chat-target-menu">
      <Menu.RadioGroup value={current.key} onValueChange={value=>{const next=options.find(option=>option.key===value);if(next)setNewChatTarget(next.target);setOpen(false);}}>
        {groups.map(([label,kind])=>{
          const rows=options.filter(option=>option.kind===kind);
          if(!rows.length)return null;
          return <Menu.Group key={kind}>
            {label&&<Menu.GroupLabel className="new-chat-target-group">{label}</Menu.GroupLabel>}
            {rows.map(option=>{const RowIcon=KIND_ICON[option.kind];return <Menu.RadioItem key={option.key} value={option.key} title={option.detail} closeOnClick>
              <RowIcon aria-hidden="true"/><span className="new-chat-target-label"><span>{option.label}</span>{option.detail&&<small>{option.detail}</small>}</span><span className="chat-sort-check">{current.key===option.key&&<Check size={14}/>}</span>
            </Menu.RadioItem>;})}
          </Menu.Group>;
        })}
      </Menu.RadioGroup>
    </Menu.Popup></Menu.Positioner></Menu.Portal>
  </Menu.Root>;
}

/** Codex-style draft chat: nothing is persisted until the first message is sent. */
export function NewChatScreen():React.ReactElement {
  const state=useStore();
  const draft=useNewChatDraft();
  const input=useRef<HTMLTextAreaElement>(null);
  const fileInput=useRef<HTMLInputElement>(null);
  const mirror=useRef<HTMLDivElement>(null);
  const composerRoot=useRef<HTMLDivElement>(null);
  const options=targetOptions(state.snapshot);
  const current=resolveTarget(draft.target,state.snapshot);
  const modEnter=state.settings['general.sendKey']==='mod-enter';
  const mounted=useRef(true);
  /** CHAT-17: the (chat, message) a background start last tried, so a retry reuses its requestId. */
  const backgroundAttempt=useRef<{key:string;chatId:string;requestId:string}|null>(null);
  useEffect(()=>()=>{mounted.current=false;},[]);

  // Draft-only toolbar state: applied to the chat once it exists (on submit), since none exists yet.
  const [toolMenu,setToolMenu]=useState<'plus'|'access'|'model'|null>(null);
  const [access,setAccessState]=useState<ComposerAccess>(()=>readFolderAccess(current.target.folderId)??'workspace');
  const accessTouched=useRef(false);
  const [fullConfirm,setFullConfirm]=useState(false);
  const cancelFull=useRef<HTMLButtonElement>(null);
  const [chosenModel,setChosenModel]=useState<{providerId:string;id:string}|null>(null);
  const [resolvedDefault,setResolvedDefault]=useState<{providerId:string;id:string;effort?:ReasoningEffort;source?:string}|null>(null);
  const [effort,setEffort]=useState<ReasoningEffort|null>(null);
  const [attachments,setAttachments]=useState<ComposerAttachment[]>([]);
  const [starting,setStarting]=useState(false);
  const [startError,setStartError]=useState('');
  // Same features an in-chat composer has: Plan mode and a Goal are deferred (applied right after the chat is
  // created, before the first send); a Sketch attaches immediately, same as any other file.
  const [planMode,setPlanMode]=useState(false);
  const [goalOpen,setGoalOpen]=useState(false);
  const [goalText,setGoalText]=useState('');
  const [sketchOpen,setSketchOpen]=useState(false);
  const [sketchEditing,setSketchEditing]=useState<string|undefined>(undefined);
  const sketches=useRef(new Map<string,SketchStroke[]>());
  // / and @: the same chip mechanics Composer uses (token in the text, chip drawn over it, id travels structurally).
  const [chips,setChips]=useState<ComposerChip[]>([]);
  const [caret,setCaret]=useState(0);
  const [selection,setSelection]=useState<{start:number;end:number}>({start:0,end:0});
  const [popoverActive,setPopoverActive]=useState(0);
  const [dismissed,setDismissed]=useState<string|null>(null);
  const [plusQuery,setPlusQuery]=useState('');
  const [projectPickerOpen,setProjectPickerOpen]=useState(false);
  const [captureSources,setCaptureSources]=useState<ComputerCaptureSource[]>([]);
  const [capturePickerOpen,setCapturePickerOpen]=useState(false);

  const noProvider=useNoProvider();
  const modelControls=useModelControlsVisible();
  const [connectAsk,setConnectAsk]=useState(false);
  const busy=draft.busy||starting;
  const canSend=!!draft.text.trim()&&!busy;
  const providers=(state.providers.value??[]).filter(provider=>provider.available);
  const modelOptions=providers.flatMap(provider=>provider.models.map(model=>({...model,provider:provider.name,providerId:provider.id})));
  // F9: with nothing picked, show exactly what chat.create will resolve for this target (user/project default,
  // else the runtime default) — never the first list entry, which the created chat would not use.
  // Before chat.defaults answers: the same first-ready-provider rule the runtime applies (empty when nothing is ready).
  const firstReady=firstReadyModel(providers);
  // #1357: the model and effort last picked in any chat, until Settings › General's default changes (a Project or folder
  // default still wins in its place).
  const settingsDefault=state.settings['general.defaultModel'];
  const startDefault=newChatDefault(resolvedDefault,usableModelPick(readModelPick(),providers,settingsDefault));
  const createdModel=chosenModel??startDefault??{providerId:firstReady.providerId,id:firstReady.model};
  const displayModel=modelOptions.find(model=>model.providerId===createdModel.providerId&&model.id===createdModel.id);
  const modelName=displayModel?.name??(state.providers.phase==='loading'?'Loading…':(createdModel.providerId?createdModel.id.split('/').pop()||'No model':'Connect a model'));
  const modelEfforts=displayModel?.efforts??[];
  const defaultEffort:ReasoningEffort=(!chosenModel&&startDefault?.effort)||displayModel?.defaultEffort||'medium';
  // #841: a route whose approvals Muster cannot answer runs Auto as Workspace; the Auto row says so.
  const routeDriver=providers.find(provider=>provider.id===createdModel.providerId)?.driver;
  const accessRows=accessOptions(routeDriver===undefined||autoApprovalSupported(routeDriver));
  const accessOption=accessRows.find(option=>option.id===access)!;
  const hasExtras=access!=='workspace'||Boolean(chosenModel)||Boolean(effort)||attachments.length>0||planMode||Boolean(goalText.trim())||chips.length>0;

  const skills=state.skills.value??[];
  const plugins=state.plugins.value??[];
  const [mcpServers,setMcpServers]=useState<McpServer[]>([]);
  const folderId=current.target.folderId;
  const folderPath=state.snapshot?.folders.find(folder=>folder.id===folderId)?.path;
  const text=draft.text;
  const vocabulary={commands:[],skills:skills.filter(skillUsable).map(skill=>({name:skill.name,id:skill.id,label:skillLabel(skill),...(skill.claude==='command'?{command:true}:skill.claude==='skill'?{claudeSkill:true}:{})})),plugins:plugins.map(plugin=>({name:plugin.name,id:plugin.id,label:pluginLabel(plugin)}))};
  const tokenRanges=findTokenRanges(text,chips,vocabulary);
  const slash=popoverBlockedFor(dismissed,text)?null:readSlashQuery(text,caret);
  const mention=slash||popoverBlockedFor(dismissed,text)?null:readMentionQuery(text,caret);
  const mentionEntries=useMentionEntries(folderId,mention?.query??'',Boolean(mention));
  // #1275 (I-10): the same "Project agents" rows a project chat's composer lists, for the project this draft is aimed at.
  const draftProject=state.snapshot?.projects.find(project=>project.id===current.target.projectId);
  const mentionProject=mention?mentionProjectFor(draftProject,folderId):null;
  const roster=useProjectAgents(mentionProject);
  const [tags,setTags]=useState<{member:ProjectMember}[]>([]);
  const recipients=mentionProjectFor(draftProject,folderId)?taggedRecipients(tags,text,draftProject?.id):[];
  // #1372: every draft's @ menu lists the user's named agents and the target folder's Claude Code agent types.
  const namedAgents=useNamedAgents();
  const claudeAgents=useClaudeAgents(folderId,Boolean(mention));
  const [namedTags,setNamedTags]=useState<NamedAgent[]>([]);
  const namedRecipients=taggedNamedAgents(namedTags,text);
  /** A retried team message reuses its requestId, so a reply lost after it landed never sends it twice. */
  const teamAttempt=useRef<{key:string;chatId:string;requestId:string}|null>(null);

  useEffect(()=>{if(state.providers.phase==='idle')void loadProviders();},[state.providers.phase]);
  // The pickers list the target folder's own .claude and .agents entries, read again when the folder changes.
  const skillPickerOpen=Boolean(slash)||toolMenu==='plus';
  useEffect(()=>{if(skillPickerOpen)void loadSkills(false,folderPath?[folderPath]:[]);},[skillPickerOpen,folderPath]);
  // #729: the + menu's Connectors & MCP rows, as in a chat's composer; read again each time the menu opens.
  useEffect(()=>{
    if(toolMenu!=='plus')return;
    let live=true;
    void invoke('mcp.servers.list',undefined).then(value=>{if(live)setMcpServers(Array.isArray(value)?value:[]);}).catch(()=>{if(live)setMcpServers([]);});
    return()=>{live=false;};
  },[toolMenu]);
  const projectId=current.target.projectId;
  const keys=usePastedKeys(folderId??'new',projectId);
  // F9: chat.defaults is exactly what chat.create resolves (Project → user default → built-in); re-asked when the
  // target or the user's default-model setting changes, or once providers load (a gone provider is skipped).
  const userDefaultModel=JSON.stringify(state.settings['general.defaultModel']??null);
  const providersReady=state.providers.phase;
  const [defaultsRevision,setDefaultsRevision]=useState(0);
  useEffect(()=>subscribe(event=>{if(event.type==='chatDefaultsChanged'&&(!event.projectId||event.projectId===projectId))setDefaultsRevision(value=>value+1);}),[projectId]);
  useEffect(()=>{
    let live=true;
    invoke('chat.defaults',{...(folderId?{folderId}:{}),...(projectId?{projectId}:{})})
      .then(defaults=>{if(live)setResolvedDefault({providerId:defaults.providerId,id:defaults.model,...(defaults.effort?{effort:defaults.effort}:{}),source:defaults.source});})
      .catch(()=>{if(live)setResolvedDefault(null);});
    return ()=>{live=false;};
  },[folderId,projectId,userDefaultModel,providersReady,defaultsRevision]);
  useLayoutEffect(()=>{
    const field=input.current;if(!field)return;
    field.style.height='0px';
    const height=Math.max(52,field.scrollHeight);
    field.style.height=`${Math.min(200,height)}px`;field.style.overflowY=height>200?'auto':'hidden';
  },[draft.text]);
  // A folder picked (or preselected) before the user touches Access seeds it from that folder's last choice.
  useEffect(()=>{
    if(accessTouched.current)return;
    const remembered=readFolderAccess(folderId);
    if(remembered)setAccessState(remembered);
  },[folderId]);
  // Outside click or Escape closes whichever toolbar popover is open (mirrors Composer's popovers).
  useEffect(()=>{
    if(!toolMenu)return;
    const inside=(target:EventTarget|null)=>Boolean((target as Element)?.closest?.('.composer-plus,.composer-access,.composer-access-menu,.composer-model-button,.composer-popover'));
    const onPointer=(event:PointerEvent)=>{if(!inside(event.target))setToolMenu(null);};
    const onKey=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();setToolMenu(null);}};
    document.addEventListener('pointerdown',onPointer);document.addEventListener('keydown',onKey);
    return ()=>{document.removeEventListener('pointerdown',onPointer);document.removeEventListener('keydown',onKey);};
  },[toolMenu]);
  useEffect(()=>{setPopoverActive(0);},[slash?.query,slash?.start,mention?.query,mention?.start]);

  const addFiles=(files:File[])=>{
    setAttachments(current=>{
      const next=[...current];let duplicate=0;
      for(const file of files){
        const key=attachmentKey(file);
        if(next.some(item=>item.key===key)){duplicate++;continue;}
        if(file.size>MAX_ATTACHMENT_BYTES){notifyError(`${file.name||'File'} is ${formatBytes(file.size)}; attachments are limited to 20 MB each.`);continue;}
        if(next.length>=MAX_ATTACHMENTS){notifyError(`You can attach up to ${MAX_ATTACHMENTS} files per message.`);break;}
        const kind=file.type.startsWith('image/')?'image' as const:'file' as const;
        const previewUrl=kind==='image'&&typeof URL.createObjectURL==='function'?URL.createObjectURL(file):undefined;
        next.push({localId:crypto.randomUUID(),key,name:attachmentName(file,kind),mime:file.type||'application/octet-stream',size:file.size,kind,state:'ready',previewUrl,file});
      }
      if(duplicate&&next.length===current.length)notifyError(duplicate===1?'That file is already attached':'Those files are already attached');
      return next;
    });
  };
  const removeAttachment=(localId:string)=>{
    setAttachments(current=>{
      const item=current.find(entry=>entry.localId===localId);
      if(item?.previewUrl?.startsWith('blob:'))URL.revokeObjectURL(item.previewUrl);
      sketches.current.delete(localId);
      return current.filter(entry=>entry.localId!==localId);
    });
  };
  const chooseAccess=(id:ComposerAccess)=>{
    accessTouched.current=true;
    // CS-B7-3: a folder where the user chose "Don't ask again" takes Full access without the confirmation.
    if(id==='full'&&!skipsFullAccessConfirm(folderId)){setToolMenu(null);setFullConfirm(true);return;}
    setAccessState(id);setToolMenu(null);
  };
  /** #840: the same dictation as an in-chat composer; final words join the end of the draft. Enter while dictating sends once they are in. */
  const [dictationNote,setDictationNote]=useState('');
  const noteTimer=useRef<number|undefined>(undefined);
  const sendAfterDictation=useRef(false);
  const [dictatedSend,setDictatedSend]=useState(0);
  const dictation=useDictation({
    onText:words=>{
      const current=getNewChatDraft().text;
      const lead=current&&!/\s$/.test(current)?' ':'';
      setNewChatText(`${current}${lead}${words.trim()}`);
      if(sendAfterDictation.current){sendAfterDictation.current=false;setDictatedSend(value=>value+1);}
    },
    flash:message=>{window.clearTimeout(noteTimer.current);setDictationNote(message);noteTimer.current=window.setTimeout(()=>setDictationNote(''),3500);},
    onIdle:()=>{sendAfterDictation.current=false;},
  });
  const listening=dictation.state.phase==='recording'||dictation.state.phase==='starting',transcribing=dictation.state.phase==='transcribing';
  useEffect(()=>()=>window.clearTimeout(noteTimer.current),[]);

  /* / and @ chip mechanics — same shape as Composer's (insertToken replaces the query, a chip is remembered). */
  const replaceRange=(start:number,end:number,insert:string,caretAfter=start+insert.length)=>{
    setNewChatText(`${text.slice(0,start)}${insert}${text.slice(end)}`);
    setCaret(caretAfter);setSelection({start:caretAfter,end:caretAfter});
    requestAnimationFrame(()=>{if(input.current){input.current.focus();input.current.setSelectionRange(caretAfter,caretAfter);}});
  };
  const insertChip=(chip:ComposerChip,range:{start:number;end:number})=>{
    const start=Math.min(range.start,text.length),end=Math.min(Math.max(range.end,start),text.length);
    const next=insertToken(text,chip.token,start,end);
    setToolMenu(null);setDismissed(null);
    setChips(current=>[...current.filter(entry=>entry.token!==chip.token),chip]);
    replaceRange(next.start,next.end,next.insert,next.caret);
  };
  const skillChip=(skill:SkillEntry):ComposerChip=>({token:skillToken(skill),kind:'skill',id:skill.id,label:skillLabel(skill)});
  const pluginChip=(plugin:PluginEntry):ComposerChip=>({token:chipToken('plugin',plugin.name),kind:'plugin',id:plugin.id,label:pluginLabel(plugin)});

  /* / and @ and + rows all come from ComposerMenu.tsx's shared builders — the exact same ones an
   * in-chat Composer uses — so the draft can never drift back out of parity with it (CHAT-05/23). */
  const DRAFT_COMMANDS=new Set<ComposerCommandId>(['plan','goal','project','sketch','model','reasoning','access']);
  const slashAtStart=slash?slashStartsInput(text,slash.start):false;
  const commandRows:MenuRow[]=!slash?[]:COMPOSER_COMMANDS.filter(command=>DRAFT_COMMANDS.has(command.id)).flatMap(command=>{
    const score=slashScore(command.command,`${command.description} ${command.keywords}`,slash.query,slashAtStart);if(score===null)return [];
    const Icon=COMMAND_ICONS[command.id]!;
    return [{key:`command:${command.id}`,section:'Commands',label:`/${command.command}`,mono:true,description:command.id==='plan'?(planMode?'Turn plan mode off':'Turn plan mode on'):command.description,
      icon:<span className={`composer-command-tile is-${command.id}`}><Icon size={12}/></span>,score,
      run:()=>{
        replaceRange(slash.start,caret,'');
        if(command.id==='plan')setPlanMode(value=>!value);
        else if(command.id==='goal')setGoalOpen(true);
        else if(command.id==='project')setProjectPickerOpen(true);
        else if(command.id==='sketch')openSketch();
        else if(command.id==='model'||command.id==='reasoning')setToolMenu('model');
        else if(command.id==='access')setToolMenu('access');
      }}];
  });
  const slashRows:MenuRow[]=!slash?[]:buildSlashRows(slash.query,skills,skill=>insertChip(skillChip(skill),{start:slash.start,end:caret}),commandRows,
    slash.start===0 ? {commands:providers.find(p=>p.id===createdModel.providerId)?.slashCommands,insert:token=>replaceRange(0,caret,token)} : undefined,slashAtStart);
  const mentionRange=mention?{start:mention.start,end:caret}:undefined;
  const mentionRows:MenuRow[]=!mention?[]:[...projectAgentRows(roster,mentionProject,mention.query,member=>{
    setTags(prev=>[...prev.filter(t=>t.member.id!==member.id),{member}]);
    setToolMenu(null);setDismissed(null);
    replaceRange(mention.start,caret,'@'+member.name+' ');
  }),...agentRows(namedAgents,claudeAgents,mention.query,agent=>{
    setNamedTags(prev=>[...prev.filter(t=>t.id!==agent.id),agent]);
    setToolMenu(null);setDismissed(null);
    replaceRange(mention.start,caret,'@'+agent.title+' ');
  },agent=>{setToolMenu(null);setDismissed(null);replaceRange(mention.start,caret,'@agent-'+agent.name+' ');}),...buildMentionRows({
    query:mention.query,files:mentionEntries.entries??[],plugins,
    onFile:entry=>insertChip({token:chipToken(entry.kind==='directory'?'folder':'file',entry.path),kind:entry.kind==='directory'?'folder':'file',id:entry.path,label:baseFileName(entry.path)},mentionRange!),
    onPlugin:plugin=>insertChip(pluginChip(plugin),mentionRange!),
  })];
  const caretRows=slash?slashRows:mention?mentionRows:[];
  const caretActive=caretRows[popoverActive]?.disabled?firstRow(caretRows):Math.min(popoverActive,caretRows.length-1);
  const caretPopoverId=slash?'new-chat-slash-options':'new-chat-mention-options';

  /* + menu ------------------------------------------------------------------ */
  const openSketch=(editing?:string)=>{setToolMenu(null);setSketchEditing(editing);setSketchOpen(true);};
  const attachSketch=(file:File,strokes:SketchStroke[],editing?:string)=>{
    if(editing)removeAttachment(editing);
    setAttachments(current=>{
      const kind='image' as const;
      const previewUrl=typeof URL.createObjectURL==='function'?URL.createObjectURL(file):undefined;
      const localId=crypto.randomUUID();
      sketches.current.set(localId,strokes);
      return [...current,{localId,key:attachmentKey(file),name:file.name,mime:file.type||'image/png',size:file.size,kind,state:'ready',previewUrl,file}];
    });
  };
  const openGoal=()=>{setToolMenu(null);setGoalOpen(true);};
  // "Capture window" needs no chat id (the capture itself is OS-level); its screenshot is staged the exact
  // same way any other file attachment is here — locally, as a real chat only exists once the draft sends.
  const captureWindow=async()=>{
    setToolMenu(null);
    if(attachments.length>=MAX_ATTACHMENTS){notifyError(`You can attach up to ${MAX_ATTACHMENTS} files per message.`);return;}
    try{
      const sources=await invoke('computer.captureSources',undefined);
      if(!sources.length){notifyError('No windows or screens available to capture');return;}
      setCaptureSources(sources);setCapturePickerOpen(true);
    }catch(cause){notifyError(cause);}
  };
  // CUA-08: the picker returns the capture (whole or a region) and, when permitted, the window's text.
  const chooseCapture=(capture:CaptureResult)=>{
    setCapturePickerOpen(false);
    try{
      const bytes=Uint8Array.from(atob(capture.dataUrl.slice(capture.dataUrl.indexOf(',')+1)),char=>char.charCodeAt(0));
      const files=[new File([bytes],capture.name,{type:'image/png',lastModified:Date.now()})];
      if(capture.accessibility){const text=accessibilityAttachment(capture.name,capture.accessibility);files.push(new File([text.text],text.name,{type:'text/plain',lastModified:Date.now()}));}
      addFiles(files);
    }catch(cause){notifyError(cause);}
  };
  // "Work in a project" retargets the draft itself (its own target picker already covers a plain folder/project
  // pick); "Record a skill" seeds the draft's own text, since the draft already *is* the new chat it would start.
  const chooseProjectTarget=(project:Project|null)=>{
    setProjectPickerOpen(false);
    if(!project){setNewChatTarget({folderId:current.target.folderId});return;}
    const primary=project.primaryFolderId&&project.folderIds.includes(project.primaryFolderId)?project.primaryFolderId:project.folderIds[0];
    if(primary)setNewChatTarget({folderId:primary,projectId:project.id});
  };
  const projects=state.snapshot?.projects??[];
  const plusRows:MenuRow[]=toolMenu!=='plus'?[]:buildAddRows({
    query:plusQuery,
    onFiles:()=>{setToolMenu(null);fileInput.current?.click();},
    onCapture:()=>void captureWindow(),
    onProject:()=>{setToolMenu(null);setProjectPickerOpen(true);},
    goalDescription:goalText.trim()?'Edit the goal this chat pursues':'Set a goal to keep pursuing',onGoal:openGoal,
    planMode,onPlan:()=>{setToolMenu(null);setPlanMode(value=>!value);},
    onRecordSkill:()=>{setToolMenu(null);setNewChatText(SKILL_RECORDER_PROMPT);},
    // "Save as skill" drafts a skill from THIS conversation's approach; the draft has no conversation yet
    // (nothing sent), so it is left out here and appears once this becomes a real, running chat.
    onSketch:()=>openSketch(),
    backgroundDescription:text.trim()?`Start this as a new chat and stay here · ${ALT_ENTER}`:`Write a message first · ${ALT_ENTER}`,backgroundDisabled:!text.trim()||busy,
    onBackground:()=>{setToolMenu(null);void handleSubmit(true);},
    onMention:()=>{setToolMenu(null);const at=input.current?.selectionStart??text.length;const lead=at>0&&!/\s/.test(text[at-1])?' ':'';replaceRange(at,at,`${lead}@`);},
    plugins,onPlugin:plugin=>insertChip(pluginChip(plugin),{start:text.length,end:text.length}),onBrowsePlugins:()=>{setToolMenu(null);openPluginsScreen('plugins');},
    skills,onSkill:skill=>insertChip(skillChip(skill),{start:text.length,end:text.length}),
    connectors:connectorEntries(mcpServers,plugins),onConnector:connector=>insertChip({token:chipToken(connector.kind,connector.label),kind:connector.kind,id:connector.key,label:connector.label},{start:text.length,end:text.length}),
  });
  const plusIndex=plusRows[popoverActive]?.disabled?firstRow(plusRows):Math.min(popoverActive,plusRows.length-1);
  const onPlusKeyDown=(event:React.KeyboardEvent<HTMLDivElement>)=>{
    if(event.nativeEvent.isComposing)return;
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();const next=nextRow(plusRows,plusIndex,event.key==='ArrowDown'?1:-1);if(next>=0)setPopoverActive(next);}
    else if(event.key==='Enter'){event.preventDefault();const row=plusRows[plusIndex];if(row&&!row.disabled)row.run();}
    else if(event.key==='Escape'){event.preventDefault();event.stopPropagation();setToolMenu(null);setPlusQuery('');}
    else if(event.key==='Backspace'){event.preventDefault();setPlusQuery(value=>value.slice(0,-1));setPopoverActive(0);}
    else if(event.key.length===1&&!event.metaKey&&!event.ctrlKey&&!event.altKey){event.preventDefault();setPlusQuery(value=>value+event.key);setPopoverActive(0);}
  };

  /** With no toolbar overrides this behaves exactly as before; overrides need the chat to exist first. */
  const handleSubmit=async(background=false)=>{
    const text=draft.text.trim();
    if(!text||busy)return;
    const target=resolveTarget(draft.target,state.snapshot).target;
    // #1275 (I-10): a message that names a project agent goes to that agent as a team message, as in a project chat
    // (the agents run on their own models, so this comes before the connect-a-model check, as it does there).
    if(draftProject&&recipients.length){void sendTeamMessage(target,draftProject.id,text,recipients.map(t=>t.member.id));return;}
    // #1372: a message that names one of the user's agents goes to that agent, as a message typed in its chat would.
    if(namedRecipients.length){void sendNamed(text);return;}
    // R9: with no model connected, point at the connect actions instead of creating a chat that cannot run.
    if(noProvider){setConnectAsk(true);return;}
    // CHAT-17: retrying the same background message reuses the chat (and requestId) its failed attempt created. If that
    // send really landed (only the reply was lost), the runtime answers the same requestId with the original run.
    const attemptKey=`${target.folderId??''}\0${target.projectId??''}\0${text}`;
    const prior=background&&backgroundAttempt.current?.key===attemptKey&&state.snapshot?.chats.some(chat=>chat.id===backgroundAttempt.current!.chatId&&!chat.archived)?backgroundAttempt.current:null;
    let chatId=prior?.chatId??unusedChatIn(target);
    // F9: a reused (unused) chat may predate the current default; it must still start on the model the draft shows.
    const reused=chatId?state.snapshot?.chats.find(chat=>chat.id===chatId):undefined;
    // A new chat is created on chat.defaults' model: the last pick (#1357) differing from it is applied, as for a reused chat.
    const differs=(model:{providerId?:string;id?:string;model?:string},from:{providerId:string;id:string})=>(model.id??model.model)!==from.id||(model.providerId??'')!==from.providerId;
    const modelToApply=chosenModel??(startDefault&&(reused?differs(reused,startDefault):!resolvedDefault||differs(resolvedDefault,startDefault))?startDefault:null);
    // The effort the draft shows (explicit pick, else the last pick's or the resolved default's) goes with the first message
    // and is seeded into the new chat's composer.
    const seedEffort=effort??(!chosenModel?startDefault?.effort:undefined);
    if(!hasExtras&&!modelToApply&&!background&&!seedEffort){void submitNewChat();return;}
    setStartError('');setStarting(true);
    if(!chatId){
      try{
        chatId=(await invoke('chat.create',{...(target.folderId?{folderId:target.folderId}:{}),...(target.projectId?{projectId:target.projectId}:{})})).id;
      }catch(cause){
        setStarting(false);setStartError(cause instanceof Error?cause.message:String(cause));notifyError(cause);return;
      }
    }
    const id=chatId!;
    if(background&&prior?.chatId!==id)backgroundAttempt.current={key:attemptKey,chatId:id,requestId:crypto.randomUUID()};
    const tasks:Promise<unknown>[]=[];
    // CHAT-08: Full access must carry acknowledgeFullAccess, and a rejection must reach the user, not vanish.
    if(access!=='workspace')tasks.push(invoke('chat.setPermissionMode',{id,permissionMode:access,...(access==='full'?{acknowledgeFullAccess:true}:{})}).catch(cause=>{notifyError(cause);throw cause;}));
    if(modelToApply)tasks.push(invoke('chat.selectProvider',{id,providerId:modelToApply.providerId,model:modelToApply.id}).catch(cause=>{notifyError(cause);throw cause;}));
    if(planMode)tasks.push(invoke('chat.update',{id,mode:'plan'}).catch(cause=>{notifyError(cause);throw cause;}));
    if(tasks.length){const settled=await Promise.allSettled(tasks);for(const result of settled)if(result.status==='rejected'){setStarting(false);setStartError(result.reason instanceof Error?result.reason.message:String(result.reason));return;}}
    if(target.folderId)saveFolderAccess(target.folderId,access);
    if(goalText.trim())void invoke('goals.set',{chatId:id,text:goalText.trim()}).catch(cause=>notifyError(cause));
    const attachmentIds:string[]=[];
    for(const item of attachments){
      if(!item.file)continue;
      try{
        const ref=await stageAttachment({chatId:id,name:item.name,mime:item.mime,dataBase64:await readFileBase64(item.file)});
        if(ref?.id)attachmentIds.push(ref.id);
      }catch(cause){notifyError(cause);}
    }
    const revokePreviews=()=>{for(const item of attachments)if(item.previewUrl?.startsWith('blob:'))URL.revokeObjectURL(item.previewUrl);};
    if(!background)revokePreviews();
    const {skillIds,pluginIds}=chipPayload(text,chips,vocabulary);
    const extras:SendExtras={...(seedEffort?{effort:seedEffort}:{}),...(skillIds.length?{skillIds}:{}),...(pluginIds.length?{pluginIds}:{})};
    if(seedEffort)seedChatEffort(id,seedEffort);
    const reset=()=>{if(mounted.current){setAttachments([]);setAccessState(readFolderAccess(folderId)??'workspace');setChosenModel(null);setEffort(null);setPlanMode(false);setGoalText('');setChips([]);setStarting(false);}};
    if(background){
      // CHAT-17 "Start in background": the chat starts and a fresh draft stays open with the same folder, model,
      // access, effort and plan choices. One requestId per (chat, message) so a retry after a lost reply replays
      // the original run instead of starting a second one; a failure puts the exact input back.
      const saved={raw:draft.text,chips,goal:goalText,attachments};
      // Re-staged attachments get new ids, so a retry carrying files is a new request (the runtime would refuse the old id).
      if(attachmentIds.length&&backgroundAttempt.current)backgroundAttempt.current={...backgroundAttempt.current,requestId:crypto.randomUUID()};
      const requestId=backgroundAttempt.current?.requestId??crypto.randomUUID();
      setNewChatText('');if(mounted.current){setAttachments([]);setGoalText('');setChips([]);setStarting(false);}
      try{
        await invoke('chat.send',{id,text,requestId,...extras,...(attachmentIds.length?{attachmentIds}:{})});
        backgroundAttempt.current=null;revokePreviews();
        notifySuccess('Started in a new chat',{label:'Open',run:()=>void selectChat(id)});
      }catch(cause){
        // Only an untouched draft gets the input back: anything typed since the failure wins.
        if(!getNewChatDraft().text){setNewChatText(saved.raw);if(mounted.current){setChips(saved.chips);setGoalText(saved.goal);setAttachments(saved.attachments);}}
        if(mounted.current)setStartError(cause instanceof Error?cause.message:String(cause));
        notifyError(cause);
      }
      focusComposer();return;
    }
    setComposerDraft(id,text);
    setNewChatText('');closeNewChat();
    void selectChat(id);
    // #1355: a new chat starts in this checkout with no question, even while another chat works here.
    await sendWithCheckoutGuard(id,{hasAttachments:attachmentIds.length>0},at=>
      sendMessage(at,text,extras,at===id?attachmentIds:[]));
    reset();
    focusComposer();
  };
  const sendNamed=async(text:string)=>{
    if(attachments.length||chips.length){setStartError('Send agent mentions separately from files and tools.');return;}
    setStartError('');setStarting(true);
    try{
      if(!await sendToNamedAgents(namedRecipients,text)){if(mounted.current)setStarting(false);return;}
    }catch(cause){if(mounted.current){setStarting(false);setStartError(cause instanceof Error?cause.message:String(cause));}notifyError(cause);return;}
    setNewChatText('');closeNewChat();
    if(mounted.current){setNamedTags([]);setStarting(false);}
  };
  /** The project chat is made (or an unused one reused) first, then the message goes to the named agents. */
  const sendTeamMessage=async(target:{folderId?:string;projectId?:string},projectId:string,text:string,memberIds:string[])=>{
    if(attachments.length||chips.length){setStartError('Send agent mentions separately from files and tools.');return;}
    setStartError('');setStarting(true);
    const key=JSON.stringify([target.folderId,projectId,text,memberIds]);
    const prior=teamAttempt.current?.key===key&&state.snapshot?.chats.some(chat=>chat.id===teamAttempt.current!.chatId&&!chat.archived)?teamAttempt.current:null;
    let chatId=prior?.chatId??unusedChatIn(target);
    if(!chatId){
      try{chatId=(await invoke('chat.create',{...(target.folderId?{folderId:target.folderId}:{}),projectId})).id;}
      catch(cause){setStarting(false);setStartError(cause instanceof Error?cause.message:String(cause));notifyError(cause);return;}
    }
    const id=chatId!;
    teamAttempt.current=prior??{key,chatId:id,requestId:crypto.randomUUID()};
    try{await invoke('project.team.message',{projectId,chatId:id,text,memberIds,requestId:teamAttempt.current.requestId});}
    catch(cause){if(mounted.current){setStarting(false);setStartError(cause instanceof Error?cause.message:String(cause));}notifyError(cause);return;}
    teamAttempt.current=null;
    setNewChatText('');closeNewChat();
    if(mounted.current){setTags([]);setStarting(false);}
    void selectChat(id);
  };
  useEffect(()=>{if(dictatedSend)void handleSubmit();},[dictatedSend]);
  const onKeyDown=(event:React.KeyboardEvent<HTMLTextAreaElement>)=>{
    if(!event.nativeEvent.isComposing&&dictation.supported&&dictation.onKeyDown(event))return;
    if(!event.nativeEvent.isComposing&&dictation.active&&event.key==='Enter'&&!event.shiftKey&&!event.altKey){event.preventDefault();if(!event.repeat){sendAfterDictation.current=true;dictation.finish();}return;}
    if(event.key==='Escape'&&draft.open&&!draft.text&&!slash&&!mention){event.preventDefault();closeNewChat();return;}
    if(caretRows.length&&(slash||mention)){
      if(event.key==='Escape'){event.preventDefault();setDismissed(text);return;}
      if((event.key==='ArrowDown'||event.key==='ArrowUp')){event.preventDefault();const next=nextRow(caretRows,caretActive,event.key==='ArrowDown'?1:-1);if(next>=0)setPopoverActive(next);return;}
      if((event.key==='Enter'||event.key==='Tab')&&caretRows[caretActive]&&!caretRows[caretActive].disabled){event.preventDefault();if(!event.repeat)caretRows[caretActive].run();return;}
    }
    if(event.key==='Enter'&&event.altKey&&!event.shiftKey&&!event.nativeEvent.isComposing){event.preventDefault();if(!event.repeat)void handleSubmit(true);return;}
    if(event.key!=='Enter'||event.shiftKey||event.altKey||event.nativeEvent.isComposing)return;
    if(modEnter&&!(event.metaKey||event.ctrlKey))return;
    event.preventDefault();
    if(!event.repeat)void handleSubmit();
  };
  return <div className="chat new-chat" data-testid="new-chat">
    <header className="chat-head"><span className="chat-head-title">New chat</span></header>
    <div className="chat-empty chat-empty-timeline new-chat-hero">
      {isWebHost()?<MessageCircle size={36} strokeWidth={1.45} className="new-chat-mark" aria-hidden="true"/>:<SquareTerminal size={40} strokeWidth={1.25} className="new-chat-mark" aria-hidden="true"/>}
      <h2 className="chat-empty-prompt">{isWebHost()?'What would you like to work on':'What should we build'}{current.kind!=='none'&&<> in <TargetMenu current={current} options={options} variant="title"/></>}?</h2>
      {/* W6-E: on first run (no chats yet) bring existing Codex / Claude Code sessions in from here, not only from Settings or ⌘K. */}
      {!isWebHost()&&state.snapshot&&state.snapshot.chats.length===0&&<button type="button" className="new-chat-import" data-testid="new-chat-import" onClick={()=>openImportConversations()}>Import conversations from Codex or Claude Code…</button>}
      {isWebHost()&&<WelcomeChecklist fallback={current.kind==='none'?<p className="hosted-first-hint">Start a chat here or choose a project in the sidebar to work with your team.</p>:null}/>}
    </div>
    {noProvider&&<ConnectModelPrompt emphasis={connectAsk}/>}
    <div ref={composerRoot} className="composer new-chat-composer" aria-busy={busy}>
      {attachments.length>0&&<div className="composer-attachments"><AttachmentStrip chatId={undefined} items={attachments} onRemove={removeAttachment} onRetry={()=>{}}
        onOpen={item=>{if(!sketches.current.has(item.localId))return false;openSketch(item.localId);return true;}}/></div>}
      {keys.review}
      <ProviderUsageWarning providerId={createdModel.providerId || undefined}/>
      {attachments.some(item=>item.kind==='image')&&imageBlindModel(providers,createdModel.providerId,createdModel.id)&&<p className="composer-image-warning" role="status" data-testid="image-blind-warning">{imageBlindWarning(imageBlindModel(providers,createdModel.providerId,createdModel.id)!)}</p>}
      <div className={`composer-field${tokenRanges.length?' has-chips':''}`}>
        {tokenRanges.length>0&&<ChipMirror text={text} ranges={tokenRanges} selected={selection} plugins={plugins} mirror={mirror}/>}
        <textarea ref={input} autoFocus className="composer-input" aria-label="Message" rows={1} value={draft.text} readOnly={busy}
          aria-keyshortcuts={modEnter?'Meta+Enter':'Enter'} placeholder={listening?(dictation.state.interim||'Listening…'):transcribing?'Transcribing…':planMode?'Describe your task to generate a plan…':'Do anything'}
          aria-controls={slash||mention?caretPopoverId:undefined} aria-expanded={slash||mention?true:undefined}
          onChange={event=>{setCaret(event.target.selectionStart);setSelection({start:event.target.selectionStart,end:event.target.selectionEnd});setDismissed(null);setNewChatText(event.target.value);}}
          onSelect={event=>{const {selectionStart:start,selectionEnd:end}=event.currentTarget;setCaret(start===end?start:-1);setSelection({start,end});}}
          onScroll={event=>{if(mirror.current)mirror.current.scrollTop=event.currentTarget.scrollTop;}}
          onPaste={keys.intercept} onKeyDown={onKeyDown}/>
      </div>
      <input ref={fileInput} type="file" multiple hidden tabIndex={-1} aria-hidden="true" onChange={event=>{addFiles(Array.from(event.target.files??[]));event.target.value='';}}/>
      {(slash||mention)&&<div data-testid="new-chat-popover" className={`composer-popover composer-caret-popover is-${slash?'slash':'mention'}`}>
        <ComposerMenuList id={caretPopoverId} label={slash?'Skills':'Mention'} rows={caretRows} active={caretActive} onActive={setPopoverActive}
          empty={slash?(state.skills.phase==='loading'?'Loading skills…':'No matching skill'):mentionEntries.error?mentionEntries.error:mentionEntries.loading?'Searching…':'No matching files, folders or plugins.'}/>
      </div>}
      {toolMenu==='plus'&&<div data-testid="composer-popover" className="composer-popover composer-plus-popover" role="dialog" aria-label="Add files and more" tabIndex={-1} onKeyDown={onPlusKeyDown}>
        {plusQuery&&<p className="composer-plus-filter"><Search size={12} aria-hidden="true"/>{plusQuery}</p>}
        <ComposerMenuList id="new-chat-plus-options" label="Add" rows={plusRows} active={plusIndex} onActive={setPopoverActive}/>
      </div>}
      {projectPickerOpen&&<ProjectPicker projects={projects} currentId={current.target.projectId} moves={true}
        onChoose={project=>chooseProjectTarget(project)} onCreate={()=>{setProjectPickerOpen(false);}} onClose={()=>setProjectPickerOpen(false)}/>}
      {capturePickerOpen&&<CaptureSourcePicker sources={captureSources} onCapture={chooseCapture} onClose={()=>setCapturePickerOpen(false)}/>}
      {modelControls&&toolMenu==='model'&&<div data-testid="composer-popover" className="composer-popover composer-model-popover" role="dialog" aria-label="Select model">
        <ModelPicker providers={providers} selected={createdModel.providerId?{providerId:createdModel.providerId,model:createdModel.id}:null} phase={state.providers.phase} error={state.providers.error}
          onSelect={model=>{setChosenModel({providerId:model.providerId,id:model.id});setEffort(null);rememberModelPick({providerId:model.providerId,model:model.id},settingsDefault);}}
          onManageHidden={()=>{setToolMenu(null);openAppSettings('models');}}
          efforts={modelEfforts} effort={effort??defaultEffort} onEffort={value=>{setEffort(value);rememberModelPick({providerId:createdModel.providerId,model:createdModel.id,effort:value},settingsDefault);}}/>
      </div>}
      {/* #1265: the same field, note and buttons as the chat's goal editor (GoalStrip.tsx), inside the composer popover. */}
      {goalOpen&&<div className="composer-popover composer-plus-popover new-chat-goal-popover" role="dialog" aria-label="Goal">
        <div className="goal-editor">
          <div className="goal-strip-row">
            <GoalGlyph size={13} aria-hidden="true" className="goal-strip-icon"/>
            <textarea data-testid="new-chat-goal" autoFocus rows={2} maxLength={GOAL_MAX_TEXT} placeholder="Describe your goal, define measurable outcomes for best results" value={goalText}
              onChange={event=>setGoalText(event.target.value)}
              onKeyDown={event=>{if(event.key==='Enter'&&!event.shiftKey){event.preventDefault();setGoalOpen(false);focusComposer();}else if(event.key==='Escape'){event.preventDefault();setGoalOpen(false);}}}/>
          </div>
          <div className="goal-editor-footer">
            <span>Muster keeps working when the chat is idle until the goal is achieved</span>
            <button type="button" onClick={()=>{setGoalText('');setGoalOpen(false);}}>Clear</button>
            <button type="button" className="is-primary" onClick={()=>{setGoalOpen(false);focusComposer();}}>Done</button>
          </div>
        </div>
      </div>}
      <div className="composer-options" role="toolbar" aria-label="Message options">
        <div className="composer-toolbar-left">
          <Tip label="Add files and more"><button type="button" className="composer-plus" aria-label="Add files and more" aria-haspopup="menu" aria-expanded={toolMenu==='plus'} disabled={busy}
            onClick={()=>{setToolMenu(current=>current==='plus'?null:'plus');setPopoverActive(0);setPlusQuery('');void loadSkills(true,folderPath?[folderPath]:[]);void loadPlugins();}}><Plus size={16}/></button></Tip>
          <Menu.Root open={toolMenu==='access'} onOpenChange={open=>setToolMenu(current=>open?'access':current==='access'?null:current)}>
            <Menu.Trigger className={`composer-access is-${access}`} aria-label={`Access: ${accessOption.label}`} title="Change permissions" disabled={busy}><accessOption.Icon size={14} aria-hidden="true"/><span className="composer-access-label">{accessOption.label}</span></Menu.Trigger>
            <MenuPopup side="top" align="start" sideOffset={6} className="composer-access-menu" aria-label="Permissions">
              <Menu.RadioGroup value={access}>{accessRows.map(option=><Menu.RadioItem key={option.id} value={option.id} render={<button type="button"/>} nativeButton closeOnClick className={`is-${option.id}`} onClick={()=>chooseAccess(option.id)}>
                <option.Icon size={15} aria-hidden="true"/><span><strong>{option.label}</strong><small>{option.description}</small></span>{access===option.id&&<Check size={13} aria-hidden="true"/>}
              </Menu.RadioItem>)}</Menu.RadioGroup>
            </MenuPopup>
          </Menu.Root>
          <TargetMenu current={current} options={options} variant="chip"/>
          {planMode&&<span className="composer-plan-chip"><Lightbulb size={12} aria-hidden="true"/>Plan mode</span>}
        </div>
        <div className="composer-toolbar-right">
          {modelControls&&<div className="composer-model-picker">
            <button type="button" className="composer-model-button" aria-label={`Model: ${modelName}`} aria-haspopup="dialog" aria-expanded={toolMenu==='model'} disabled={busy||(!modelOptions.length&&state.providers.phase!=='loading')}
              title="Select model" onClick={()=>setToolMenu(current=>current==='model'?null:'model')}>
              <span className="composer-model">{modelName}</span>{modelEfforts.length>0&&<span className="composer-effort-label">{EFFORT_LABELS[effort??defaultEffort]}</span>}<ChevronDown size={12} aria-hidden="true"/>
            </button>
          </div>}
          {dictation.supported&&<Tip label={listening?'Stop and transcribe (Esc cancels)':transcribing?'Transcribing…':`Dictate (hold ${DICTATION_SHORTCUT_LABEL()} to talk)`}><button type="button" data-testid="composer-mic" className={`composer-mic${listening?' is-listening':''}${transcribing?' is-transcribing':''}`} aria-label={listening?'Stop dictation':transcribing?'Transcribing':'Dictate'} aria-pressed={listening} aria-keyshortcuts="Meta+Shift+D Control+Shift+D" disabled={busy||transcribing} onClick={dictation.toggle}>{transcribing?<LoaderCircle size={15} className="composer-spin"/>:<Mic size={15}/>}</button></Tip>}
          <Tip label={busy?'Starting chat…':modEnter?`Start chat (${MOD_ENTER}) · Start in background and stay here (${ALT_ENTER})`:`Start chat (Enter) · Start in background and stay here (${ALT_ENTER})`}><button type="button" className="composer-send" aria-label={busy?'Starting chat':modEnter?'Send (⌘Enter)':'Send (Enter)'} disabled={!canSend} onClick={()=>void handleSubmit()}>
            {busy?<LoaderCircle size={15} className="composer-spin"/>:<ArrowUp size={15} strokeWidth={2.25}/>}
          </button></Tip>
        </div>
      </div>
      {dictationNote?<span className="composer-status" role="status" aria-live="polite">{dictationNote}</span>
        :dictation.active?<span className={`composer-status is-dictation${listening?' is-recording':''}`} role="status" aria-live="polite">{transcribing?'Transcribing…':`Listening…${dictation.state.interim?` ${dictation.state.interim}`:''} · Esc to cancel`}</span>:null}
      {(draft.error||startError)&&<div className="composer-error" role="alert">Chat could not start: {draft.error||startError} Your message is kept.</div>}
    </div>
    <SketchPad open={sketchOpen} initial={sketchEditing?sketches.current.get(sketchEditing):undefined} onClose={()=>{setSketchOpen(false);requestAnimationFrame(()=>input.current?.focus());}}
      onAttach={(file,strokes)=>attachSketch(file,strokes,sketchEditing)}/>
    <FullAccessConfirm open={fullConfirm} folderName={state.snapshot?.folders.find(folder=>folder.id===folderId)?.name} cancelRef={cancelFull} canRemember={Boolean(folderId)}
      onOpenChange={setFullConfirm} onConfirm={remember=>{setAccessState('full');setFullConfirm(false);if(remember)setFullAccessSkip(folderId,true);}}/>
  </div>;
}
/** A menu already dismissed for this exact text stays closed until the text changes (mirrors Composer). */
function popoverBlockedFor(dismissed:string|null,text:string):boolean { return dismissed!==null&&dismissed===text; }

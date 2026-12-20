import {ReviewScope} from '../components/ReviewScope';
import {useEffect,useRef,useState} from 'react';
import {ActivityIndicator,AppState,FlatList,KeyboardAvoidingView,Platform,Pressable,ScrollView,StyleSheet,Text,TextInput,View} from 'react-native';
import {Button} from '../components/Button';
import {useAdaptiveFrame} from '../adaptiveFrame';
import {MusterMark} from '../components/MusterMark';
import {Markdown} from '../components/Markdown';
import {Icon} from '../components/Icon';
import {AgentAvatar} from '../components/AgentAvatar';
import {ChatEdges} from '../components/ChatEdges';
import {WorkspaceDrawer} from '../components/WorkspaceDrawer';
import {assistantSourceRows} from '../../../agent-app/src/shared/assistant-monitoring';
import {AGENT_AVATARS} from '../../../agent-app/src/shared/agent-avatars';
import {ModelChooser, type ModelChoice} from '../components/ModelChooser';
import {hostedWorkspaceOrigin,loadHostedWorkspace,saveHostedWorkspace} from '../hosted-workspace';
import * as client from '../hostedClient';
import {modelControlsAllowed,personalAgentsAllowed,usePolicy} from '../teamPolicy';
import {radius,space,themed,type,useTheme} from '../theme';

type Message={id:string;kind:string;text:string};
type Thread={revision:number;items:Message[]};

export function HostedScreen({initialAssistantId,onOpenWorkspaces}: {initialAssistantId?: string;onOpenWorkspaces?():void} = {}){
  const s=useStyles(),c=useTheme();
  const pane=useAdaptiveFrame();
  const drafts=useRef(new Map<string,string>());
  const [signed,setSigned]=useState<boolean|null>(null);
  const [url,setUrl]=useState(''),[user,setUser]=useState(''),[password,setPassword]=useState('');
  const [people,setPeople]=useState<client.HostedAssistant[]>([]);
  const [monitoring,setMonitoring]=useState<{id:string;health?:client.HostedMonitoring}|null>(null);
  const [connectionsOpen,setConnectionsOpen]=useState(false),[avatarBusy,setAvatarBusy]=useState(false),[avatarPickerOpen,setAvatarPickerOpen]=useState(false);
  const [modelChoices,setModelChoices]=useState<ModelChoice[]>([]);
  const [person,setPerson]=useState<client.HostedAssistant|null>(null);
  const [thread,setThread]=useState<Thread|null>(null);
  const [draft,setDraft]=useState(''),[name,setName]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [refresh,setRefresh]=useState(0);
  const [offline,setOffline]=useState(false);
  const policy=usePolicy(signed,refresh);
  const agentsOn=personalAgentsAllowed(policy),modelsOn=modelControlsAllowed(policy);
  const openedInitial=useRef(false);
  useEffect(()=>{
    openedInitial.current=false;
    if(!initialAssistantId||!person)return;
    const target=initialAssistantId==='only'?(people.length===1?people[0]:undefined):people.find(p=>p.id===initialAssistantId);
    if(target){openedInitial.current=true;if(target.id!==person.id)select(target);}
    else select(null);
  },[initialAssistantId]);
  function clearAccount(){
    drafts.current.clear();openedInitial.current=false;
    setSigned(false);setUser('');setPassword('');setPeople([]);setPerson(null);
    setDraft('');setName('');setThread(null);setConnectionsOpen(false);
    setMonitoring(null);setModelChoices([]);setAvatarPickerOpen(false);
  }
  function handleAccessFailure(failure:unknown){
    const status=(failure as {status?:number}|null)?.status;
    if(!signed||(status!==401&&status!==403))return false;
    setOffline(false);
    setThread(null);setPerson(null);setDraft('');setName('');
    if(status===401){
      clearAccount();
      setError('Your server session expired. Sign in again.');
    }else{
      if(person)drafts.current.delete(person.id);
      setPeople(list=>list.filter(item=>item.id!==person?.id));
      setError('Your account no longer has access to this request.');
    }
    return true;
  }
  const pending=useRef(false);
  useEffect(()=>{
    let active=true;
    void Promise.all([loadHostedWorkspace(),client.restore(),client.sessionOrigin()]).then(([saved,ok,activeOrigin])=>{
      const origin=ok?activeOrigin:saved;
      if(active){setUrl(origin??'');setSigned(ok);}
    }).catch(()=>{if(active){setSigned(false);setError('Unable to open the saved session.');}});
    return ()=>{active=false;};
  },[]);
  useEffect(()=>{
    if(!signed||!agentsOn)return;
    let revision:number|undefined;
    let active=true,loading=false,timer:ReturnType<typeof setTimeout>;
    async function update(){
      if(!active||loading||AppState.currentState==='background')return;
      clearTimeout(timer);
      loading=true;
      try{
        if(person){
          const data=await client.readAssistant(person.id,revision);
          if(active&&data){
            revision=data.revision;
            setThread({revision:data.revision,items:data.items.map(m=>({...m,text:m.text??''}))});
          }
        }else{
          const list=await client.listAssistants();
          const visible=list.filter(p=>!('archived' in p&&p.archived));
          if(active){setPeople(visible);if(!openedInitial.current&&initialAssistantId){const chosen=initialAssistantId==='only'?(visible.length===1?visible[0]:undefined):visible.find(p=>p.id===initialAssistantId);if(chosen){openedInitial.current=true;select(chosen);}}}
        }
        if(active)setOffline(false);
      }catch(failure){
        if(active&&!handleAccessFailure(failure))setOffline(true);
      }
      finally{loading=false;if(active)timer=setTimeout(update,person?5000:30000);}
    }
    void update();
    const sub=AppState.addEventListener('change',state=>{if(state==='active')void update();});
    return ()=>{active=false;sub.remove();clearTimeout(timer);};
  },[signed,agentsOn,person,refresh,initialAssistantId]);
  useEffect(()=>{if(!signed||!agentsOn||!person||!modelsOn||typeof client.hostedModels!=='function')return;let live=true;void client.hostedModels().then(providers=>{if(!live)return;setModelChoices(providers.flatMap(provider=>provider.models.map(model=>({providerId:provider.id,providerName:provider.name,modelId:model.id,modelName:model.name}))));}).catch(()=>{if(live)setError('Models are unavailable. Try again later.');});return()=>{live=false;};},[signed,agentsOn,person?.id,modelsOn]);
  useEffect(()=>{
    if(!signed||!agentsOn||!person||!connectionsOpen)return;
    const id=person.id;
    let live=true,timer:ReturnType<typeof setTimeout>;
    async function update(){
      if(AppState.currentState!=='background'){
        try{const health=await client.monitoring(id);if(live)setMonitoring({id,health});}
        catch{if(live)setMonitoring({id});}
      }
      if(live)timer=setTimeout(update,15000);
    }
    void update();
    return ()=>{live=false;clearTimeout(timer);};
  },[signed,agentsOn,person?.id,connectionsOpen,refresh]);
  async function run(action:()=>Promise<void>,failure:string){
    if(pending.current)return;
    pending.current=true;setBusy(true);setError('');
    try{await action();}catch(reason){if(!handleAccessFailure(reason))setError(failure);}finally{pending.current=false;setBusy(false);}
  }
  function select(next:client.HostedAssistant|null){
    setConnectionsOpen(false);setMonitoring(null);
    if(person)drafts.current.set(person.id,draft);
    setError('');setDraft(next?drafts.current.get(next.id)??'':'');setThread(null);setPerson(next);
  }
  const warning=<>
    {error?<Text accessibilityRole="alert" style={s.error}>{error}</Text>:null}
    {offline?<View style={s.row}>
      <Text accessibilityRole="alert" style={[s.hint,{flex:1,marginBottom:0}]}>Connection interrupted</Text>
      <Button label="Retry connection" small kind="tint" disabled={busy} onPress={()=>setRefresh(n=>n+1)}/>
    </View>:null}
  </>;
  if(signed===null)return <ActivityIndicator style={s.page}/>;
  if(signed&&person&&agentsOn)return <ReviewScope key={person.id} chatId={person.id}><ChatEdges onTools={()=>setConnectionsOpen(true)}><View ref={pane.ref} onLayout={pane.onLayout} testID="hosted-frame" style={[s.frame,{
    paddingLeft:Math.max(pane.safe.left,pane.inset),paddingRight:Math.max(pane.safe.right,-pane.inset),
  }]}>
    {pane.rail>0?<ScrollView testID="hosted-rail" style={[s.rail,{width:pane.rail-pane.safe.left,marginRight:pane.gap}]}>
      <Text style={s.group}>Agents</Text>
      {people.map(p=><Pressable key={p.id} accessibilityRole="button" accessibilityState={{selected:p.id===person.id}}
        disabled={busy||p.id===person.id} style={[s.entry,p.id===person.id&&{backgroundColor:c.fill}]} onPress={()=>select(p)}>
        <AgentAvatar name={p.title} avatar={p.assistantAvatar} size={28}/><Text numberOfLines={1} style={s.name}>{p.title}</Text>
      </Pressable>)}
    </ScrollView>:null}
    <KeyboardAvoidingView key="thread" style={s.thread} behavior={Platform.OS==='ios'?'padding':undefined} keyboardVerticalOffset={pane.frame.y}>
    <View style={pane.top?{height:pane.top,marginBottom:pane.gap}:s.page}>
    <View style={s.row}>
      <Button label="All agents" disabled={busy} small kind="plain" onPress={()=>select(null)}/>
      <Pressable accessibilityRole="button" accessibilityLabel={`Open ${person.title} profile`} onPress={()=>setConnectionsOpen(true)}><AgentAvatar name={person.title} avatar={person.assistantAvatar} size={32}/></Pressable><Text numberOfLines={1} style={s.name}>{person.title}</Text>
      {modelsOn&&modelChoices.length?<ModelChooser choices={modelChoices} selectedProviderId={person.providerId} selectedModelId={person.model} disabled={busy} onSelect={async choice=>{try{const updated=await client.selectHostedModel(person.id,choice.providerId,choice.modelId);setPeople(current=>current.map(entry=>entry.id===updated.id?updated:entry));setPerson(updated);}catch{setError('Could not switch model. Try again.');}}}/>:null}
    </View>
    <WorkspaceDrawer side="right" open={connectionsOpen} onClose={()=>setConnectionsOpen(false)}>
      <View style={s.drawerHead}>
        <Text style={s.drawerTitle} numberOfLines={1}>{person.title}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Close connections" style={{padding:13}} onPress={()=>setConnectionsOpen(false)}>
          <Icon name="x" size={19} color={c.muted}/>
        </Pressable>
      </View>
      <ScrollView style={s.page} keyboardShouldPersistTaps="handled">
      <Pressable accessibilityRole="button" accessibilityLabel="Choose avatar" accessibilityState={{expanded:avatarPickerOpen}} onPress={()=>setAvatarPickerOpen(value=>!value)} style={s.avatarDisclosure}><Text style={s.drawerLabel}>Avatar</Text><Text style={s.sourceState}>{avatarPickerOpen?'Hide':'Choose avatar'}</Text><Icon name={avatarPickerOpen?'chevU':'chevD'} size={15} color={c.muted}/></Pressable>
      {avatarPickerOpen?<View style={s.avatarChoices}>{AGENT_AVATARS.map(avatar=><Pressable key={avatar.id} accessibilityRole="button" accessibilityLabel={`Choose ${avatar.label}`} disabled={avatarBusy} onPress={()=>{setAvatarBusy(true);void client.updateAssistant(person.id,avatar.id).then(updated=>{setPeople(current=>current.map(entry=>entry.id===updated.id?updated:entry));setPerson(current=>current?.id===person.id?{...current,assistantAvatar:updated.assistantAvatar}:current);setAvatarPickerOpen(false);}).catch(()=>setError('Could not save avatar choice.')).finally(()=>setAvatarBusy(false));}} style={[s.avatarChoice,person.assistantAvatar===avatar.id&&{backgroundColor:c.accentTint}]}><AgentAvatar name={person.title} avatar={avatar.id} size={38}/><Text numberOfLines={1} style={s.avatarLabel}>{avatar.label}</Text></Pressable>)}</View>:null}
      <Text style={s.drawerLabel}>Connections</Text>
      {monitoring?.id!==person.id?<ActivityIndicator/>:!monitoring.health?
        <Text role="alert" style={s.hint}>Connection status unavailable. Retrying…</Text>:
        <View>
          {assistantSourceRows(monitoring.health).map(row=><View key={row.source+':'+row.account} style={s.drawerRow}>
            <View style={[s.dot,{marginTop:7,backgroundColor:row.state==='connected'?c.success:row.state==='error'?c.danger:row.state==='stale'?c.warning:c.muted}]}/>
            <View style={s.drawerCopy}>
              <Text style={s.sourceName}>{row.label}{row.account?' · '+row.account:''}</Text>
              <Text style={s.sourceState}>{row.account?
                ({connected:'Connected',stale:'Last seen over 5 minutes ago',error:'Check connection',disconnected:'Disconnected',revoked:'Revoked'})[row.state]+(row.queueDepth?' · '+row.queueDepth+' queued':'')
                :row.detail}</Text>
            </View>
          </View>)}
        </View>}
      </ScrollView>
    </WorkspaceDrawer>
    <FlatList style={s.page} inverted contentContainerStyle={s.messages}
      data={(thread?.items??[]).filter(m=>['user','assistant','notice'].includes(m.kind)&&m.text).reverse()}
      keyExtractor={m=>m.id} renderItem={({item})=>item.kind==='user'
        ? <Text selectable style={s.bubble}>{item.text}</Text>
        : <View style={s.reply}><Markdown text={item.text}/></View>}/>
    </View>
    {warning}
    <View style={[s.composer,{marginBottom:Math.max(8,pane.safe.bottom),marginTop:pane.top?'auto':8}]}>
      <TextInput multiline editable={!busy} style={s.message} placeholderTextColor={c.muted} placeholder={'Message '+person.title}
        accessibilityLabel={'Message '+person.title} value={draft} onChangeText={setDraft}/>
      <Pressable accessibilityRole="button" accessibilityLabel="Send message" disabled={busy||!draft.trim()}
        style={[s.send,!draft.trim()&&{opacity:0.4}]} onPress={()=>void run(async()=>{
          await client.sendAssistant(person.id,draft.trim());setDraft('');setRefresh(n=>n+1);
        },'Delivery unconfirmed. Check the conversation before trying again.')}>
        {busy?<ActivityIndicator color={c.background}/>:<Icon name="up" size={22} color={c.background}/>}
      </Pressable>
    </View>
  </KeyboardAvoidingView></View></ChatEdges></ReviewScope>;
  return <ScrollView style={s.page} keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
    <MusterMark size={36}/>
    <Text style={s.title}>{signed?'Agents':'Sign in to your server'}</Text>
    {warning}
    {!signed?<><Text style={s.hint}>Use the same HTTPS address and account you use on the web.</Text>
      <TextInput accessibilityLabel="Server address" placeholder="https://muster.example.com" keyboardType="url" autoCapitalize="none" autoCorrect={false} style={s.field} placeholderTextColor={c.muted} value={url} onChangeText={setUrl}/>
      <TextInput accessibilityLabel="Username" placeholder="Username" autoComplete="username" autoCapitalize="none" autoCorrect={false} style={s.field} placeholderTextColor={c.muted} value={user} onChangeText={setUser}/>
      <TextInput accessibilityLabel="Password" placeholder="Password" autoComplete="current-password" secureTextEntry style={s.field} placeholderTextColor={c.muted} value={password} onChangeText={setPassword}/>
      <Button kind="primary" label="Sign in" busy={busy} disabled={!hostedWorkspaceOrigin(url)||!user.trim()||!password} onPress={()=>void run(async()=>{
        const origin=hostedWorkspaceOrigin(url)!;
        try{await client.signIn(origin,user.trim(),password);}finally{setPassword('');}
        setUrl(origin);setSigned(true);await saveHostedWorkspace(origin).catch(()=>{});
      },'Sign-in failed. Check your address and account.')}/>
    </>:<>
      <Text style={s.hint}>{url}</Text>
      {onOpenWorkspaces?<Button label="Team workspaces" kind="secondary" onPress={onOpenWorkspaces}/>:null}
      {!policy.loaded?<ActivityIndicator/>:!agentsOn?<Text style={s.hint}>Personal agents are turned off for your team. Your team workspaces are below.</Text>:null}
      {agentsOn&&people.map(p=><Pressable accessibilityRole="button" key={p.id} style={s.person} disabled={busy} onPress={()=>select(p)}>
        <AgentAvatar name={p.title} avatar={p.assistantAvatar} size={44}/>
        <Text style={s.name} numberOfLines={1}>{p.title}</Text>
        {p.status==='running'?<ActivityIndicator/>:null}
      </Pressable>)}
      {agentsOn?<><TextInput accessibilityLabel="New agent name" placeholder="Name a new agent" maxLength={48} style={s.field} placeholderTextColor={c.muted} value={name} onChangeText={setName}/>
      <Button label="Create agent" kind="primary" busy={busy} disabled={!name.trim()} onPress={()=>void run(async()=>{
        const created=await client.createAssistant(name.trim());setName('');select(created);
      },'Could not create an agent. Check your server permissions.')}/></>:null}
      <Button label="Sign out" kind="plain" disabled={busy} onPress={()=>void run(async()=>{
        const revoked=await client.signOut();clearAccount();setOffline(false);if(revoked===false)setError("Signed out here. Your server was unreachable. Revoke the token in server settings.");
      },'Could not clear this session.')}/>
    </>}
  </ScrollView>;
}
const useStyles=themed(c=>StyleSheet.create({
  page:{flex:1,backgroundColor:c.background},
  frame:{flex:1,flexDirection:'row',backgroundColor:c.background},
  thread:{flex:1,minWidth:0,maxWidth:760,marginHorizontal:'auto'},
  rail:{flexGrow:0,flexShrink:0,backgroundColor:c.surface,padding:12},
  group:{...type.headline,color:c.muted,padding:12},
  entry:{padding:14,borderRadius:radius.well,flexDirection:'row'},

  content:{width:'100%',maxWidth:560,alignSelf:'center',gap:space.m,padding:space.margin,paddingTop:32},
  title:{...type.title1,color:c.text},hint:{...type.body,color:c.muted,marginBottom:8},
  field:{...type.body,color:c.text,backgroundColor:c.surface,padding:space.l,borderRadius:radius.well},
  error:{...type.footnote,color:c.danger,padding:12},
  row:{flexDirection:'row',alignItems:'center',padding:8,gap:8},
  person:{flexDirection:'row',alignItems:'center',gap:14,paddingVertical:10},
  name:{...type.headline,color:c.text,flex:1},
  initial:{...type.headline,color:c.accent,backgroundColor:c.accentTint,textAlign:'center',lineHeight:44,width:44,borderRadius:22,overflow:'hidden'},
  messages:{paddingHorizontal:space.margin,paddingVertical:space.m},
  bubble:{...type.body,color:c.text,backgroundColor:c.bubble,padding:14,maxWidth:'85%',alignSelf:'flex-end',borderRadius:22,marginVertical:10},
  reply:{marginVertical:10},composer:{flexDirection:'row',alignItems:'flex-end',backgroundColor:c.surface,margin:12,marginBottom:32,padding:7,borderRadius:26},
  message:{flex:1,...type.body,color:c.text,padding:10,maxHeight:150},
  send:{width:44,height:44,alignItems:'center',justifyContent:'center',backgroundColor:c.text,borderRadius:22},
  monitoring:{marginHorizontal:12,marginBottom:4,padding:10,borderRadius:14,backgroundColor:c.raised,gap:6},monitoringTitle:{...type.footnote,color:c.muted,fontWeight:'600'},source:{flexDirection:'row',alignItems:'center',gap:6,minWidth:0},dot:{width:7,height:7,borderRadius:4},sourceName:{minWidth:0,...type.headline,color:c.text},sourceState:{...type.caption,color:c.muted},monitoringEmpty:{...type.footnote,color:c.muted},
  drawerHead:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingBottom:space.m},drawerTitle:{...type.title2,color:c.text},drawerLabel:{...type.footnote,color:c.muted,fontWeight:'600',marginTop:space.s},avatarDisclosure:{flexDirection:'row',alignItems:'center',gap:space.s,minHeight:40},avatarChoices:{flexDirection:'row',flexWrap:'wrap',gap:space.s},avatarChoice:{width:'30%',alignItems:'center',gap:4,padding:4,borderRadius:12},avatarLabel:{...type.caption,color:c.text,textAlign:'center'},drawerRow:{flexDirection:'row',alignItems:'flex-start',gap:space.s,paddingVertical:space.s},drawerCopy:{flex:1,minWidth:0},
}));

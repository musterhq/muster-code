import {ReviewScope} from '../components/ReviewScope';
import {useEffect,useRef,useState} from 'react';
import {ActivityIndicator,AppState,FlatList,KeyboardAvoidingView,Platform,Pressable,ScrollView,StyleSheet,Text,TextInput,View} from 'react-native';
import {Button} from '../components/Button';
import {useAdaptiveFrame} from '../adaptiveFrame';
import {MusterMark} from '../components/MusterMark';
import {Markdown} from '../components/Markdown';
import {Icon} from '../components/Icon';
import {hostedWorkspaceOrigin,loadHostedWorkspace,saveHostedWorkspace} from '../hosted-workspace';
import * as client from '../hostedClient';
import {radius,space,themed,type,useTheme} from '../theme';

type Message={id:string;kind:string;text:string};
type Thread={revision:number;items:Message[]};

export function HostedScreen({initialAssistantId}: {initialAssistantId?: string} = {}){
  const s=useStyles(),c=useTheme();
  const pane=useAdaptiveFrame();
  const drafts=useRef(new Map<string,string>());
  const [signed,setSigned]=useState<boolean|null>(null);
  const [url,setUrl]=useState(''),[user,setUser]=useState(''),[password,setPassword]=useState('');
  const [people,setPeople]=useState<client.HostedAssistant[]>([]);
  const [person,setPerson]=useState<client.HostedAssistant|null>(null);
  const [thread,setThread]=useState<Thread|null>(null);
  const [draft,setDraft]=useState(''),[name,setName]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const [refresh,setRefresh]=useState(0);
  const [offline,setOffline]=useState(false);
  const openedInitial=useRef(false);
  useEffect(()=>{
    openedInitial.current=false;
    if(!initialAssistantId||!person)return;
    const target=initialAssistantId==='only'?(people.length===1?people[0]:undefined):people.find(p=>p.id===initialAssistantId);
    if(target){openedInitial.current=true;if(target.id!==person.id)select(target);}
    else select(null);
  },[initialAssistantId]);
  function handleAccessFailure(failure:unknown){
    const status=(failure as {status?:number}|null)?.status;
    if(!signed||(status!==401&&status!==403))return false;
    setOffline(false);
    setThread(null);setPerson(null);setDraft('');setName('');
    if(status===401){
      drafts.current.clear();setSigned(false);setPeople([]);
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
    if(!signed)return;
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
  },[signed,person,refresh,initialAssistantId]);
  async function run(action:()=>Promise<void>,failure:string){
    if(pending.current)return;
    pending.current=true;setBusy(true);setError('');
    try{await action();}catch(reason){if(!handleAccessFailure(reason))setError(failure);}finally{pending.current=false;setBusy(false);}
  }
  function select(next:client.HostedAssistant|null){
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
  if(person)return <ReviewScope key={person.id} chatId={person.id}><View ref={pane.ref} onLayout={pane.onLayout} testID="hosted-frame" style={[s.frame,{
    paddingLeft:Math.max(pane.safe.left,pane.inset),paddingRight:Math.max(pane.safe.right,-pane.inset),
  }]}>
    {pane.rail>0?<ScrollView testID="hosted-rail" style={[s.rail,{width:pane.rail-pane.safe.left,marginRight:pane.gap}]}>
      <Text style={s.group}>Assistants</Text>
      {people.map(p=><Pressable key={p.id} accessibilityRole="button" accessibilityState={{selected:p.id===person.id}}
        disabled={busy||p.id===person.id} style={[s.entry,p.id===person.id&&{backgroundColor:c.fill}]} onPress={()=>select(p)}>
        <Text numberOfLines={1} style={s.name}>{p.title}</Text>
      </Pressable>)}
    </ScrollView>:null}
    <KeyboardAvoidingView key="thread" style={s.thread} behavior={Platform.OS==='ios'?'padding':undefined} keyboardVerticalOffset={pane.frame.y}>
    <View style={pane.top?{height:pane.top,marginBottom:pane.gap}:s.page}>
    <View style={s.row}>
      <Button label="All assistants" disabled={busy} small kind="plain" onPress={()=>select(null)}/>
      <Text numberOfLines={1} style={s.name}>{person.title}</Text>
    </View>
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
  </KeyboardAvoidingView></View></ReviewScope>;
  return <ScrollView style={s.page} keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
    <MusterMark size={36}/>
    <Text style={s.title}>{signed?'Assistants':'Sign in to your server'}</Text>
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
      {people.map(p=><Pressable accessibilityRole="button" key={p.id} style={s.person} disabled={busy} onPress={()=>select(p)}>
        <Text style={s.initial}>{Array.from(p.title)[0]}</Text>
        <Text style={s.name} numberOfLines={1}>{p.title}</Text>
        {p.status==='running'?<ActivityIndicator/>:null}
      </Pressable>)}
      <TextInput accessibilityLabel="New assistant name" placeholder="Name a new assistant" maxLength={48} style={s.field} placeholderTextColor={c.muted} value={name} onChangeText={setName}/>
      <Button label="Create assistant" kind="primary" busy={busy} disabled={!name.trim()} onPress={()=>void run(async()=>{
        const created=await client.createAssistant(name.trim());setName('');select(created);
      },'Could not create an assistant. Check your server permissions.')}/>
      <Button label="Sign out" kind="plain" disabled={busy} onPress={()=>void run(async()=>{
        const revoked=await client.signOut();drafts.current.clear();setOffline(false);if(revoked===false)setError("Signed out here. Your server was unreachable. Revoke the token in server settings.");setPeople([]);setSigned(false);setUser('');setName('');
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
}));

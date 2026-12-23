/** Team workspaces (#1078): choose a workspace, describe the result you want, and see only the requests that need you.
 *  A workspace is a server project. Work appears on its tickets as Progress, Evidence and Review; there is no runs screen.
 *  Everything goes through existing server commands, and the server decides what this person may see or do. */
import {useCallback,useEffect,useRef,useState} from 'react';
import {ActivityIndicator,AppState,KeyboardAvoidingView,Linking,Platform,Pressable,ScrollView,StyleSheet,Text,TextInput,View} from 'react-native';
import {useAdaptiveFrame} from '../adaptiveFrame';
import {Button} from '../components/Button';
import {Icon} from '../components/Icon';
import {radius,space,themed,type,useTheme} from '../theme';
import * as client from '../hostedClient';
import {useLiveRefresh} from '../hostedLive';

const initial=(name:string)=>(name.trim()[0]??'?').toUpperCase();
const stateLabel=(state:string)=>({running:'Working',review:'In review',implemented:'In review',verified:'Done',failed:'Needs attention',blocked:'Needs attention','needs-input':'Needs input',cancelled:'Cancelled'} as Record<string,string>)[state]??'Queued';

export function WorkspaceList({onOpen}:{onOpen(projectId:string):void}){
  const s=useStyles(),c=useTheme();
  const [list,setList]=useState<client.Workspace[]|null>(null),[offline,setOffline]=useState(false),[tick,setTick]=useState(0);
  useEffect(()=>{
    let live=true;
    client.workspaces().then(v=>{if(live){setList(v);setOffline(false);}},()=>{if(live)setOffline(true);});
    const sub=AppState.addEventListener('change',st=>{if(st==='active')setTick(n=>n+1);});
    return()=>{live=false;sub.remove();};
  },[tick]);
  // A ticket changing in any workspace may change how many are waiting for you.
  const liveState=useLiveRefresh(useCallback(()=>setTick(n=>n+1),[]));
  return <ScrollView style={s.page} contentContainerStyle={s.content}>
    <Text accessibilityRole="header" style={s.title}>Workspaces</Text>
    {liveState==='down'&&!offline?<Text style={s.muted}>Live updates paused. Reconnecting; this list still refreshes every 30 seconds.</Text>:null}
    {offline?<Offline onRetry={()=>setTick(n=>n+1)}/>:null}
    {list===null&&!offline?<ActivityIndicator/>:null}
    {list?.length===0?<Text style={s.muted}>You are not in a workspace yet. Ask your team for an invitation.</Text>:null}
    {list?.map(w=><Pressable key={w.id} accessibilityRole="button" accessibilityLabel={w.waiting?`${w.name}, ${w.waiting} waiting for you`:w.name} onPress={()=>onOpen(w.id)} style={({pressed})=>[s.row,pressed&&{opacity:.7}]}>
      <View style={s.badge}><Text style={s.badgeText}>{initial(w.name)}</Text></View>
      <View style={{flex:1}}><Text numberOfLines={1} style={s.name}>{w.name}</Text><Text style={s.muted}>{w.role==='viewer'?'View only':'Team workspace'}</Text></View>
      {w.waiting?<View style={s.pill}><Text style={s.pillText}>{w.waiting}</Text></View>:null}
      <Icon name="chevR" size={18} color={c.muted}/>
    </Pressable>)}
  </ScrollView>;
}

function Offline({onRetry}:{onRetry():void}){
  const s=useStyles();
  return <View style={s.notice}><Text accessibilityRole="alert" style={[s.muted,{flex:1}]}>You’re offline. What you see may be out of date, and requests and approvals are paused.</Text><Button label="Retry" small kind="tint" onPress={onRetry}/></View>;
}

const MAX_FILES=20;
const sizeLabel=(bytes:number)=>bytes<1024?bytes+' B':bytes<1048576?(bytes/1024).toFixed(bytes<10240?1:0)+' KB':(bytes/1048576).toFixed(1)+' MB';
const isAuth=(failure:unknown)=>(failure as {code?:string}|null)?.code==='auth';

/** `loading` and `none` (no access, or access ended) both mean no composer and no review controls. */
type Access=client.WorkspaceRole|'loading'|'none';
const canAct=(access:Access)=>access==='owner'||access==='editor';

/** `ticketId` is a deep link (an alert or a shared link). It only ever opens a ticket the signed-in person's own list contains; any other
 *  id, a hidden one, one from another workspace or one that never existed, gets the same neutral note. */
export function WorkspaceScreen({projectId,ticketId}:{projectId:string;ticketId?:string}){
  const s=useStyles(),c=useTheme(),pane=useAdaptiveFrame();
  const [workspace,setWorkspace]=useState<client.Workspace|null>(null);
  const [access,setAccess]=useState<Access>('loading');
  const [tickets,setTickets]=useState<client.WorkspaceTicket[]|null>(null);
  const [offline,setOffline]=useState(false),[tick,setTick]=useState(0),[ended,setEnded]=useState(false);
  const [openId,setOpenId]=useState<string|null>(null),[linked,setLinked]=useState<'pending'|'opened'|'unavailable'>('pending');
  const [draft,setDraft]=useState(''),[sending,setSending]=useState(false),[sendError,setSendError]=useState('');
  const sendingNow=useRef(false);
  // The server says a ticket here changed: refresh now rather than at the next 30-second poll.
  const liveState=useLiveRefresh(useCallback(()=>setTick(n=>n+1),[]),projectId);
  const revoke=useCallback(()=>{setAccess('none');setTickets(null);setOpenId(null);setDraft('');setWorkspace(null);setEnded(true);},[]);
  useEffect(()=>{
    let live=true;
    async function refresh(){
      try{
        const all=await client.workspaces();
        if(!live)return;
        const mine=all.find(w=>w.id===projectId);
        if(!mine){revoke();return;}
        setWorkspace(mine);setAccess(mine.role);setEnded(false);
        const list=await client.workspaceTickets(projectId,mine.name);
        if(live){setTickets(list);setOffline(false);if(ticketId)setLinked(prev=>prev!=='pending'?prev:list.some(t=>t.id===ticketId)?'opened':'unavailable');}
      }catch(failure){
        if(!live)return;
        if(isAuth(failure))revoke();
        else{setOffline(true);}
      }
    }
    void refresh();
    const timer=setInterval(()=>{if(AppState.currentState!=='background')void refresh();},30000);
    const sub=AppState.addEventListener('change',st=>{if(st==='active')void refresh();});
    return()=>{live=false;clearInterval(timer);sub?.remove();};
  },[projectId,tick,revoke,ticketId]);
  useEffect(()=>{if(linked==='opened'&&ticketId)setOpenId(ticketId);},[linked,ticketId]);
  const acting=canAct(access)&&!offline;
  const mine=(tickets??[]).filter(t=>t.needsYou??t.state==='review');
  const rest=(tickets??[]).filter(t=>!mine.includes(t));
  async function send(){
    const text=draft.trim();
    if(!text||sendingNow.current||!acting)return;
    sendingNow.current=true;setSending(true);setSendError('');
    try{await client.createWorkspaceRequest(projectId,text);setDraft('');setTick(n=>n+1);}
    catch(failure){if(isAuth(failure))revoke();else setSendError('Could not send this request. Check your access and try again.');}
    finally{sendingNow.current=false;setSending(false);}
  }
  const open=tickets?.find(t=>t.id===openId)??null;
  const wide=pane.rail>0;
  const detail=open?<Detail key={open.id} projectId={projectId} ticket={open} access={access} offline={offline} onChanged={()=>setTick(n=>n+1)} onRevoked={revoke}/>:null;
  const toggle=(t:client.WorkspaceTicket)=>setOpenId(openId===t.id?null:t.id);
  const list=<ScrollView style={wide?{width:pane.rail,flexGrow:0}:{flex:1}} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
    <Text accessibilityRole="header" style={s.title} numberOfLines={2}>{workspace?.name??'Workspace'}</Text>
    {ended?<Text accessibilityRole="alert" style={s.alert}>Your access to this workspace has ended. Ask the team owner if this is a mistake.</Text>:null}
    {offline&&!ended?<Offline onRetry={()=>setTick(n=>n+1)}/>:null}
    {liveState==='down'&&!offline&&!ended?<Text style={s.muted}>Live updates paused. Reconnecting; this list still refreshes every 30 seconds.</Text>:null}
    {linked==='unavailable'&&!ended?<Text accessibilityRole="alert" style={s.muted}>That ticket isn’t available here.</Text>:null}
    {tickets===null&&!offline&&!ended?<ActivityIndicator/>:null}
    {mine.length?<><Text style={s.section}>Needs your review</Text>{mine.map(t=><TicketRow key={t.id} ticket={t} on={openId===t.id} onPress={()=>toggle(t)}/>)}</>:null}
    {!wide&&open&&mine.includes(open)?detail:null}
    {rest.length?<><Text style={s.section}>Everything else</Text>{rest.map(t=><TicketRow key={t.id} ticket={t} on={openId===t.id} onPress={()=>toggle(t)}/>)}</>:null}
    {!wide&&open&&!mine.includes(open)?detail:null}
    {tickets?.length===0?<Text style={s.muted}>Nothing here yet.{acting?' Describe a result below to get started.':''}</Text>:null}
  </ScrollView>;
  return <View testID="workspace-frame" ref={pane.ref} onLayout={pane.onLayout} style={s.page}><KeyboardAvoidingView style={s.page} behavior={Platform.OS==='ios'?'padding':undefined} keyboardVerticalOffset={pane.frame.y}>
    <View style={[s.panes,{paddingLeft:pane.safe.left,paddingRight:pane.safe.right}]}>
      {list}
      {wide?<ScrollView testID="workspace-detail" style={{flex:1}} contentContainerStyle={s.content}>{detail??<Text style={s.muted}>Choose a ticket to see its progress, evidence and review.</Text>}</ScrollView>:null}
    </View>
    {access==='loading'||ended?null
      :acting?<View testID="workspace-composer" style={[s.composer,{marginBottom:Math.max(space.m,pane.safe.bottom),marginLeft:Math.max(space.m,pane.safe.left),marginRight:Math.max(space.m,pane.safe.right)}]}>
        <TextInput multiline accessibilityLabel="Describe the result you want" placeholder="Describe the result you want" placeholderTextColor={c.muted} value={draft} onChangeText={setDraft} editable={!sending} maxLength={3000} style={s.input}/>
        <Pressable accessibilityRole="button" accessibilityLabel="Send request" accessibilityState={{disabled:!draft.trim()||sending}} disabled={!draft.trim()||sending} onPress={()=>void send()} style={[s.send,!draft.trim()&&{opacity:.4}]}><Icon name="up" size={20} color={c.background}/></Pressable>
      </View>
      :offline?null:<Text testID="workspace-composer-note" style={[s.muted,{padding:space.margin,paddingBottom:Math.max(space.margin,pane.safe.bottom)}]}>You can read this workspace. Ask an editor to make requests.</Text>}
    {sendError?<Text accessibilityRole="alert" style={[s.error,{paddingHorizontal:space.margin}]}>{sendError}</Text>:null}
  </KeyboardAvoidingView></View>;
}

function TicketRow({ticket,on,onPress}:{ticket:client.WorkspaceTicket;on:boolean;onPress():void}){
  const s=useStyles(),c=useTheme();
  return <Pressable accessibilityRole="button" accessibilityLabel={'Open '+(ticket.key?ticket.key+' ':'')+ticket.title} accessibilityState={{expanded:on}} onPress={onPress} style={s.ticket}>
    <View style={[s.dot,{backgroundColor:ticket.needsYou??ticket.state==='review'?c.warning:ticket.state==='verified'?c.success:c.muted}]}/>
    <View style={{flex:1}}>{ticket.key?<Text style={s.muted}>{ticket.key}</Text>:null}<Text numberOfLines={2} style={s.name}>{ticket.title}</Text><Text style={s.muted}>{stateLabel(ticket.state)}</Text></View>
    <Icon name={on?'chevU':'chevD'} size={16} color={c.muted}/>
  </Pressable>;
}

function Detail({projectId,ticket,access,offline,onChanged,onRevoked}:{projectId:string;ticket:client.WorkspaceTicket;access:Access;offline:boolean;onChanged():void;onRevoked():void}){
  const s=useStyles(),c=useTheme();
  const [data,setData]=useState<client.WorkspaceReview|null>(null),[note,setNote]=useState(''),[confirming,setConfirming]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[tick,setTick]=useState(0);
  const pending=useRef(false);
  const [files,setFiles]=useState<client.WorkspaceFile[]>([]),[fileNote,setFileNote]=useState(''),[opening,setOpening]=useState<string|null>(null);
  const load=useCallback(()=>setTick(n=>n+1),[]);
  useEffect(()=>{
    let live=true;
    client.workspaceReview(projectId,ticket.id).then(v=>{if(live)setData(v);},failure=>{if(!live)return;if(isAuth(failure))onRevoked();else setMessage('Could not load this ticket. Check your connection and reopen it.');});
    return()=>{live=false;};
  },[projectId,ticket.id,ticket.revision,tick]);
  // Files are listed apart from the review: a ticket without any, or a server that cannot list them, still shows its evidence and review.
  useEffect(()=>{
    let live=true;
    client.workspaceFiles(projectId,ticket.id).then(v=>{if(live)setFiles(v);},failure=>{if(live&&isAuth(failure))onRevoked();});
    return()=>{live=false;};
  },[projectId,ticket.id,ticket.revision,tick]);
  /** The server makes a one-use link for this person; the system browser downloads it, which is the phone's own save and share flow. */
  async function openFile(file:client.WorkspaceFile){
    if(opening||offline)return;
    setOpening(file.id);setFileNote('');
    try{await Linking.openURL(await client.hostedFileLink(file.id));}
    catch(failure){
      if(isAuth(failure)){onRevoked();return;}
      setFileNote((failure as {status?:number}|null)?.status===404?'This file is no longer available.':'Could not open this file. Check your connection and try again.');
      load();
    }finally{setOpening(null);}
  }
  async function decide(decision:'approve'|'request_changes'){
    const review=data?.review;
    if(!review||pending.current||offline||!canAct(access))return;
    if(decision==='request_changes'&&!note.trim())return;
    pending.current=true;setBusy(true);setMessage('');
    try{
      await client.decideWorkspaceReview(projectId,ticket.id,{decision,note,freshness:review.freshness});
      setNote('');setConfirming(false);setMessage(decision==='approve'?'Approved.':'Sent back with your note.');onChanged();load();
    }catch(failure){
      setConfirming(false);
      if(isAuth(failure)){onRevoked();return;}
      setMessage((failure as {code?:string}).code==='stale'?'This review changed while you were looking. We reloaded it; check it before deciding.':'Could not confirm your decision. Reload and check the current review.');
      load();
    }finally{pending.current=false;setBusy(false);}
  }
  const review=data?.review,readOnly=access==='viewer',unknown=access==='loading'||access==='none';
  return <View style={s.detail}>
    <Text style={s.name} numberOfLines={3}>{ticket.title}</Text>
    <Text style={s.label}>Progress</Text>
    <Text style={s.body}>{stateLabel(ticket.state)}{review?` · ${review.kind==='approval'?'Approval':'Review'} ${review.stage} of ${review.stages}`:''}</Text>
    {review?.lastDecision?<Text style={s.muted}>{review.lastDecision}</Text>:null}
    <Text style={s.label}>Evidence</Text>
    {data===null?<ActivityIndicator/>:data.evidence.summary.length||data.evidence.files.length?<>
      {data.evidence.summary.map(line=><Text key={line} style={s.body}>{line}</Text>)}
      {data.evidence.files.slice(0,MAX_FILES).map(f=><Text key={f.path} numberOfLines={1} ellipsizeMode="middle" style={s.file}>{f.path}</Text>)}
      {data.evidence.files.length>MAX_FILES?<Text style={s.muted}>and {data.evidence.files.length-MAX_FILES} more</Text>:null}
    </>:<Text style={s.muted}>No evidence recorded yet.</Text>}
    {files.length?<>
      <Text style={s.label}>Files</Text>
      {files.map(f=><View key={f.id} style={s.fileRow}>
        <View style={{flex:1}}>
          <Text numberOfLines={1} ellipsizeMode="middle" style={s.file}>{f.name}</Text>
          <Text style={s.muted}>{f.state==='stored'?sizeLabel(f.size)+' · sha '+f.sha256.slice(0,12):f.state==='too-large'?'Too large, not kept ('+sizeLabel(f.size)+')':'Removed'}</Text>
        </View>
        {f.state==='stored'?<Button label="Open or save" small kind="tint" disabled={offline||opening!==null} busy={opening===f.id} onPress={()=>void openFile(f)}/>:null}
      </View>)}
      {fileNote?<Text accessibilityRole="alert" style={s.error}>{fileNote}</Text>:null}
    </>:null}
    <Text style={s.label}>Review</Text>
    {!review?<Text style={s.muted}>Nothing is waiting on you here.</Text>
      :unknown?<Text style={s.muted}>Checking your access…</Text>
      :readOnly?<Text style={s.muted}>You can read this workspace, but only an editor can decide.</Text>
      :offline?<Text style={s.muted}>You’re offline. Reconnect to approve or send this back.</Text>
      :<>
        {review.feedback?<Text style={s.muted}>{review.feedback}</Text>:null}
        <TextInput accessibilityLabel="Review note" placeholder="Add a review note" placeholderTextColor={c.muted} multiline maxLength={4000} editable={!busy} value={note} onChangeText={setNote} style={s.note}/>
        {confirming?<Button label="Confirm approval" kind="primary" busy={busy} onPress={()=>void decide('approve')}/>
          :<Button label="Approve" kind="primary" disabled={busy} onPress={()=>setConfirming(true)}/>}
        <Button label="Request changes" kind="secondary" disabled={busy||!note.trim()} onPress={()=>void decide('request_changes')}/>
      </>}
    {message?<Text accessibilityRole="alert" style={message.startsWith('Approved')||message.startsWith('Sent')?s.muted:s.error}>{message}</Text>:null}
  </View>;
}

const useStyles=themed(c=>StyleSheet.create({
  page:{flex:1,backgroundColor:c.background},panes:{flex:1,flexDirection:'row'},alert:{...type.subhead,color:c.text,backgroundColor:c.warningTint,borderRadius:radius.well,padding:space.m},
  content:{width:'100%',maxWidth:640,alignSelf:'center',padding:space.margin,gap:space.m,paddingBottom:space.xl},
  title:{...type.title1,color:c.text},section:{...type.footnote,color:c.muted,fontWeight:'600',marginTop:space.m},
  muted:{...type.footnote,color:c.muted},body:{...type.subhead,color:c.text},error:{...type.footnote,color:c.danger},
  row:{flexDirection:'row',alignItems:'center',gap:space.m,backgroundColor:c.surface,borderRadius:radius.card,padding:space.l,minHeight:64},
  badge:{width:40,height:40,borderRadius:12,backgroundColor:c.accentTint,alignItems:'center',justifyContent:'center'},badgeText:{...type.headline,color:c.accent},
  name:{...type.headline,color:c.text,flexShrink:1},pill:{backgroundColor:c.warningTint,borderRadius:12,paddingHorizontal:9,paddingVertical:2},pillText:{...type.footnote,color:c.warning,fontWeight:'700'},
  notice:{flexDirection:'row',alignItems:'center',gap:space.m,backgroundColor:c.surface,borderRadius:radius.well,padding:space.m},
  ticket:{flexDirection:'row',alignItems:'center',gap:space.m,backgroundColor:c.surface,borderRadius:radius.well,padding:space.l,minHeight:56},dot:{width:8,height:8,borderRadius:4},
  detail:{backgroundColor:c.raised,borderRadius:radius.well,padding:space.l,gap:space.s},label:{...type.footnote,color:c.muted,fontWeight:'600',marginTop:space.s},
  file:{...type.code,color:c.text},fileRow:{flexDirection:'row',alignItems:'center',gap:space.m},note:{...type.body,color:c.text,backgroundColor:c.surface,borderRadius:radius.well,padding:space.m,minHeight:72,textAlignVertical:'top'},
  composer:{flexDirection:'row',alignItems:'flex-end',gap:space.s,backgroundColor:c.surface,borderRadius:26,margin:space.m,padding:7},
  input:{flex:1,...type.body,color:c.text,padding:10,maxHeight:140},send:{width:44,height:44,borderRadius:22,backgroundColor:c.text,alignItems:'center',justifyContent:'center'},
}));
